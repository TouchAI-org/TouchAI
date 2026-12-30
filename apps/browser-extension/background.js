// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { autoCaptureBlock } from './src/auto-gate.js';
import { CONFIG_KEY, normaliseConfig } from './src/config.js';
import { captureLinuxDo, locateLinuxDo } from './src/linuxdo.js';
import { createNativeClient } from './src/native.js';
import { captureNodeSeek, locateNodeSeek, readNodeSeekPage } from './src/nodeseek.js';
import { readLinuxDoPage } from './src/page-reader.js';
import {
    createCaptureEnvelope,
    createStatusEnvelope,
    feedbackFor,
    responseCode,
} from './src/protocol.js';
import {
    REPLY_MENU_ID,
    REPLY_MENU_PATTERNS,
    REPLY_MENU_TITLE,
    REPLY_RESET_MESSAGE,
    REPLY_TARGET_MESSAGE,
    PAGE_SCRIPT_SITES,
    SITE_BOOKMARK_MESSAGE,
    SITE_BOOKMARK_RESET_MESSAGE,
    YOUTUBE_BOOKMARK_SITE,
    replySiteByKey,
    replySiteFor,
    sameReplyPage,
    siteScriptRegistrationId,
    siteScriptRegistrationShape,
} from './src/reply-access.js';
import { captureV2ex, locateV2ex, readV2exPage } from './src/v2ex.js';
import { captureX, locateX, readXPage } from './src/x.js';
import { captureYouTube, locateYouTube, readYouTubePage } from './src/youtube.js';

const native = createNativeClient({
    connectNative: (name) => chrome.runtime.connectNative(name),
});
const SAVE_SELECTION = 'touchai-save-selection';
const SAVE_YOUTUBE_TIME = 'touchai-save-time';
const SAVE_CURRENT_PAGE_MESSAGE = 'touchai-save-current-page';
const REPLY_TICKET_LIMIT = 32;
const REPLY_TOKEN_CHARS = 64;
const REPLY_ID_CHARS = 64;
const LINUX_DO_BOOKMARK_MESSAGE = 'touchai-linuxdo-bookmark-confirmed';
const FAVORITE_CANDIDATE_LIMIT = 128;

const ADAPTERS = [
    { locate: locateLinuxDo, read: readLinuxDoPage, capture: captureLinuxDo },
    { locate: locateNodeSeek, read: readNodeSeekPage, capture: captureNodeSeek },
    { locate: locateV2ex, read: readV2exPage, capture: captureV2ex },
    { locate: locateX, read: readXPage, capture: captureX },
    { locate: locateYouTube, read: readYouTubePage, capture: captureYouTube },
];

// A right-click names a reply only while its ticket lives in this worker's memory.
const replyTickets = new Map();
const replyInFlight = new Set();
const pageSiteGenerations = new Map();
const favoriteCandidates = new Map();
const seenFavoriteCandidates = new Set();
const siteBookmarkCandidates = new Map();
const seenSiteBookmarkCandidates = new Set();
let pageScriptSync = Promise.resolve();
let replyOrder = 0;

chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.removeAll(() => {
        chrome.contextMenus.create({
            id: SAVE_SELECTION,
            title: '保存选中文字到 TouchAI',
            contexts: ['selection'],
        });
        chrome.contextMenus.create({
            id: SAVE_YOUTUBE_TIME,
            title: '记下这个时刻',
            contexts: ['video', 'page'],
            documentUrlPatterns: [
                'https://www.youtube.com/watch*',
                'https://www.youtube.com/shorts/*',
            ],
        });
        chrome.contextMenus.create({
            id: REPLY_MENU_ID,
            title: REPLY_MENU_TITLE,
            contexts: ['page'],
            documentUrlPatterns: REPLY_MENU_PATTERNS,
        });
    });
    void queuePageScriptSync();
});

chrome.runtime.onStartup?.addListener(() => {
    void queuePageScriptSync();
});

chrome.permissions?.onAdded?.addListener(() => {
    void queuePageScriptSync();
});

chrome.permissions?.onRemoved?.addListener((permissions) => {
    const removedOrigins = permissions?.origins ?? [];
    const affectedSites = [];
    for (const site of PAGE_SCRIPT_SITES) {
        // A host grant lives in `origins`; `permissions` only ever names API permissions.
        const schemeWildcard = site.origin.startsWith('https://') ? 'https://*/*' : 'http://*/*';
        if (
            !removedOrigins.includes(site.origin) &&
            !removedOrigins.includes(schemeWildcard) &&
            !removedOrigins.includes('<all_urls>')
        ) {
            continue;
        }
        // Retire now, so a registration answer still on its way cannot arm the site it lost.
        bumpPageSiteGeneration(site.key);
        retirePageSite(site.key);
        affectedSites.push(site);
    }
    if (affectedSites.length === PAGE_SCRIPT_SITES.length) {
        void queuePageScriptSync();
    } else {
        for (const site of affectedSites) void queuePageScriptSync(site.key);
    }
});

chrome.tabs?.onUpdated?.addListener((tabId, changeInfo) => {
    // A document that moved on cannot answer for the reply the user pointed at.
    if (changeInfo?.status === 'loading' || changeInfo?.url || changeInfo?.status === 'complete') {
        retireReplyTab(tabId);
        retireFavoriteTab(tabId);
    }
});

chrome.tabs?.onRemoved?.addListener((tabId) => {
    retireReplyTab(tabId);
    retireFavoriteTab(tabId);
});

chrome.action.onClicked.addListener((tab) => {
    void saveTab(tab, 'parent');
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === SAVE_SELECTION) {
        void saveTab(tab, 'selection', info.selectionText ?? '');
        return;
    }
    if (info.menuItemId === SAVE_YOUTUBE_TIME) {
        void saveTab(tab, 'time');
        return;
    }
    if (info.menuItemId === REPLY_MENU_ID) {
        void saveReply(tab, info);
    }
});

// What the page reports is a request only: sender, URL and the browser's own answer decide.
chrome.runtime?.onMessage?.addListener((message, sender, sendResponse) => {
    if (message?.type === SAVE_CURRENT_PAGE_MESSAGE) {
        if (
            sender?.id !== chrome.runtime.id ||
            sender.url !== chrome.runtime.getURL('options.html')
        ) {
            return false;
        }
        void saveCurrentPageFromPopup().then(
            (feedback) => sendResponse(feedback),
            (error) => {
                console.warn('touchai: popup save failed', error);
                sendResponse(feedbackFor('capture-failed'));
            }
        );
        return true;
    }
    if (message?.type === REPLY_TARGET_MESSAGE) {
        void acceptReplyTarget(message, sender);
        return false;
    }
    if (message?.type === LINUX_DO_BOOKMARK_MESSAGE) {
        void acceptLinuxDoBookmark(message, sender);
    }
    if (message?.type === SITE_BOOKMARK_MESSAGE) {
        void acceptSiteBookmark(message, sender);
    }
    return false;
});

function adapterFor(url) {
    return ADAPTERS.find((adapter) => adapter.locate(url)) ?? null;
}

async function resolveTabUrl(tab) {
    if (tab?.url) return tab.url;
    if (!tab?.id) return '';
    const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => location.href,
    });
    return result?.result ?? '';
}

async function readSnapshot(tabId, adapter, intent, token = null) {
    const [result] = await chrome.scripting.executeScript({
        target: { tabId },
        func: adapter.read,
        args: token === null ? [intent] : [intent, token],
    });
    return result?.result ?? null;
}

async function saveTab(tab, intent, selectionText = '') {
    if (!tab?.id) return feedbackFor('capture-failed');
    let feedback;
    try {
        const adapter = adapterFor(await resolveTabUrl(tab));
        if (!adapter)
            throw Object.assign(new Error('unsupported-page'), {
                code: 'unsupported-page',
            });
        const snapshot = await readSnapshot(tab.id, adapter, intent);
        if (!snapshot) throw Object.assign(new Error('capture-failed'), { code: 'capture-failed' });
        const payload = adapter.capture(snapshot, selectionText, { intent });
        const response = await native.send(createCaptureEnvelope(payload));
        feedback = feedbackFor(responseCode(response));
    } catch (error) {
        feedback = feedbackFor(error?.code ?? 'capture-failed');
    }
    await showFeedback(tab.id, feedback);
    return feedback;
}

async function saveCurrentPageFromPopup() {
    const tab = await activeNormalTab();
    if (!tab?.id) return feedbackFor('capture-failed');
    return saveTab(tab, 'parent');
}

async function activeNormalTab() {
    try {
        const window = await chrome.windows?.getLastFocused?.({ windowTypes: ['normal'] });
        if (Number.isInteger(window?.id)) {
            const tabs = await chrome.tabs?.query?.({ active: true, windowId: window.id });
            const tab = tabs?.[0];
            if (tab?.id) return tab;
        }
    } catch {
        // Fall through to the tab query used by browsers without windows.getLastFocused.
    }
    try {
        const tabs = await chrome.tabs?.query?.({ active: true, windowType: 'normal' });
        return tabs?.[0] ?? null;
    } catch {
        return null;
    }
}

function failure(code) {
    return Object.assign(new Error(code), { code });
}

function pageSiteGeneration(siteKey) {
    if (!pageSiteGenerations.has(siteKey)) pageSiteGenerations.set(siteKey, 0);
    return pageSiteGenerations.get(siteKey);
}

function bumpPageSiteGeneration(siteKey) {
    pageSiteGenerations.set(siteKey, pageSiteGeneration(siteKey) + 1);
}

async function grantedOnce(site) {
    try {
        // This call answers with a plain boolean, so anything else is not a grant.
        return (await chrome.permissions?.contains?.({ origins: [site.origin] })) === true;
    } catch {
        return false;
    }
}

// One sweep at a time keeps a slow teardown from unarming a site the user just granted again.
function queuePageScriptSync(onlySiteKey = null) {
    pageScriptSync = pageScriptSync
        .then(() => sweepPageScriptInjection(onlySiteKey))
        .catch((error) => {
            console.warn('touchai: page script injection sweep failed', error);
        });
    return pageScriptSync;
}

async function sweepPageScriptInjection(onlySiteKey) {
    for (const site of PAGE_SCRIPT_SITES) {
        if (onlySiteKey && site.key !== onlySiteKey) continue;
        const marker = pageSiteGeneration(site.key);
        const granted = await grantedOnce(site);
        if (pageSiteGeneration(site.key) !== marker) continue;
        if (granted) await armPageScriptSite(site, marker);
        else await disarmPageScriptSite(site);
    }
}

async function armPageScriptSite(site, marker) {
    if (!chrome.scripting?.registerContentScripts) return;
    const registration = siteScriptRegistrationShape(site);
    try {
        await chrome.scripting.registerContentScripts([registration]);
    } catch {
        // The id usually survives a worker reload, so asking to change it is the retry.
        try {
            await chrome.scripting.updateContentScripts([registration]);
        } catch (error) {
            console.warn('touchai: page script could not be armed', site.key, error);
            return;
        }
    }
    // A permission the user took back while this was open must not leave a live listener.
    if (pageSiteGeneration(site.key) !== marker) return;
    await activatePageScript(site, marker);
}

async function activatePageScript(site, marker) {
    // Only tabs of the origin the user granted are candidates, so no tabs permission is needed.
    for (const tabId of await candidateTabIds(site.origin)) {
        if (pageSiteGeneration(site.key) !== marker) return;
        const documentId = await pinnedTopDocument(tabId, site.origin);
        if (!documentId || pageSiteGeneration(site.key) !== marker) continue;
        try {
            await chrome.scripting.executeScript({
                target: { tabId, documentIds: [documentId] },
                files: siteScriptRegistrationShape(site).js,
            });
        } catch {
            // A tab that moved on mid-flight arms its next document when that document loads.
        }
    }
}

// A tab id outlives its document, so only the browser's own answer may name what gets armed.
async function pinnedTopDocument(tabId, originPattern) {
    try {
        const [probe] = await chrome.scripting.executeScript({
            target: { tabId, frameIds: [0] },
            func: (origin) => location.origin === origin,
            args: [new URL(originPattern).origin],
        });
        if (probe?.result !== true || probe.frameId !== 0 || !probe.documentId) return null;
        return String(probe.documentId);
    } catch {
        return null;
    }
}

async function disarmPageScriptSite(site) {
    bumpPageSiteGeneration(site.key);
    retirePageSite(site.key);
    const id = siteScriptRegistrationId(site.key);
    try {
        // The list says whether this id stands, so a never-granted site asks for nothing.
        const held = await chrome.scripting?.getRegisteredContentScripts?.({ ids: [id] });
        // An unreadable list still gets the removal, because a live registration keeps injecting.
        if (!Array.isArray(held) || held.length) {
            await chrome.scripting?.unregisterContentScripts?.({ ids: [id] });
        }
    } catch (error) {
        console.warn('touchai: page script could not be unarmed', site.key, error);
    } finally {
        // Removing a script never clears a page it already entered, so the page is always told.
        await notifySiteReset(site);
    }
}

function siteBookmarkName(siteKey) {
    if (siteKey === 'x') return 'x.com';
    if (siteKey === 'v2ex') return 'v2ex.com';
    if (siteKey === YOUTUBE_BOOKMARK_SITE.key) return YOUTUBE_BOOKMARK_SITE.site;
    return null;
}

function siteBookmarkDefinition(siteName) {
    if (siteName === YOUTUBE_BOOKMARK_SITE.site) return YOUTUBE_BOOKMARK_SITE;
    if (!['x.com', 'v2ex.com'].includes(siteName)) return null;
    const site = replySiteByKey(siteName === 'v2ex.com' ? 'v2ex' : 'x');
    return site ? { ...site, site: siteName } : null;
}

async function candidateTabIds(origin) {
    try {
        const tabs = await chrome.tabs?.query?.({ status: 'complete', url: origin });
        return (tabs ?? []).map((tab) => tab?.id).filter((id) => Number.isInteger(id));
    } catch {
        return [];
    }
}

async function openTabIds() {
    try {
        const tabs = await chrome.tabs?.query?.({ status: 'complete' });
        return (tabs ?? []).map((tab) => tab?.id).filter((id) => Number.isInteger(id));
    } catch {
        return [];
    }
}

// A teardown speaks for one site, so another granted site keeps its listener.
async function notifySiteReset(site) {
    for (const tabId of await openTabIds()) {
        try {
            await chrome.tabs.sendMessage(tabId, { type: REPLY_RESET_MESSAGE, site: site.key });
        } catch {
            // A tab with no script has nothing to clear.
        }
        if (site.key === 'linuxdo') {
            try {
                await chrome.tabs.sendMessage(tabId, {
                    type: 'touchai-linuxdo-bookmark-reset',
                    site: site.key,
                });
            } catch {
                // The LINUX DO favorite listener may not have been injected in this tab.
            }
        }
        const bookmarkSite = siteBookmarkName(site.key);
        if (bookmarkSite) {
            try {
                await chrome.tabs.sendMessage(tabId, {
                    type: SITE_BOOKMARK_RESET_MESSAGE,
                    site: bookmarkSite,
                });
            } catch {
                // A page without this bookmark listener has nothing to clear.
            }
        }
    }
}

function eachReplyTicket(visit) {
    for (const ticket of [...replyTickets.values(), ...replyInFlight]) visit(ticket);
}

function retireReplyTab(tabId) {
    eachReplyTicket((ticket) => {
        if (ticket.tabId === tabId) ticket.retired = true;
    });
    replyTickets.delete(tabId);
    retireSiteBookmarkTab(tabId);
}

function retireFavoriteTab(tabId) {
    for (const candidate of favoriteCandidates.values()) {
        if (candidate.tabId === tabId) candidate.retired = true;
    }
}

function retireSiteBookmarkTab(tabId) {
    for (const candidate of siteBookmarkCandidates.values()) {
        if (candidate.tabId === tabId) candidate.retired = true;
    }
}

function favoriteCandidateIsCurrent(candidate) {
    return (
        !candidate.retired &&
        favoriteCandidates.get(candidate.key) === candidate &&
        !candidate.completed
    );
}

function siteBookmarkCandidateIsCurrent(candidate) {
    return (
        !candidate.retired &&
        siteBookmarkCandidates.get(candidate.key) === candidate &&
        !candidate.completed
    );
}

async function readLinkageConfig() {
    try {
        const stored = await chrome.storage.local.get(CONFIG_KEY);
        return normaliseConfig(stored?.[CONFIG_KEY]);
    } catch {
        return null;
    }
}

function validPairingStatus(response, requestId) {
    return (
        response?.v === 1 &&
        response.id === requestId &&
        response.ok === true &&
        !Object.hasOwn(response, 'itemId')
    );
}

async function acceptLinuxDoBookmark(message, sender) {
    const tabId = sender?.tab?.id;
    const site = replySiteByKey('linuxdo');
    const candidateId = String(message?.candidateId ?? '');
    const postNumber = String(message?.postNumber ?? '');
    const url = String(message?.url ?? '');
    if (!site || !Number.isSafeInteger(tabId) || !Number.isSafeInteger(sender?.frameId)) return;
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0) return;
    if (!sender.documentId || !site.page.test(url) || !sameReplyPage(sender.url, url)) return;
    if (!/^[A-Za-z0-9_-]{1,64}$/u.test(candidateId) || !/^\d{1,12}$/u.test(postNumber)) {
        return;
    }

    const key = `${tabId}:${sender.documentId}:${candidateId}`;
    if (seenFavoriteCandidates.has(key)) return;
    seenFavoriteCandidates.add(key);
    if (seenFavoriteCandidates.size > FAVORITE_CANDIDATE_LIMIT) {
        seenFavoriteCandidates.delete(seenFavoriteCandidates.values().next().value);
    }
    const candidate = {
        key,
        tabId,
        documentId: String(sender.documentId),
        postNumber,
        url,
        retired: false,
        completed: false,
    };
    favoriteCandidates.set(key, candidate);

    let feedback = null;
    try {
        const config = await readLinkageConfig();
        if (!favoriteCandidateIsCurrent(candidate) || !config) return;
        const granted = await grantedOnce(site);
        const blocked = autoCaptureBlock({
            config,
            site: 'linux.do',
            granted,
            paired: true,
        });
        if (['disabled', 'excluded', 'not-granted'].includes(blocked)) return;
        if (blocked) throw failure(blocked);

        const statusRequest = createStatusEnvelope();
        const status = await native.send(statusRequest);
        if (!validPairingStatus(status, statusRequest.id)) throw failure('pairing-rejected');
        if (!favoriteCandidateIsCurrent(candidate)) return;

        const currentConfig = await readLinkageConfig();
        if (!currentConfig || !granted || !(await grantedOnce(site))) {
            throw failure('not-authorized');
        }
        const stillAllowed = autoCaptureBlock({
            config: currentConfig,
            site: 'linux.do',
            granted: true,
            paired: true,
        });
        if (stillAllowed) return;
        const results = await chrome.scripting.executeScript({
            target: { tabId, documentIds: [candidate.documentId], allFrames: false },
            func: readLinuxDoPage,
            args: ['favorite', null, candidate.postNumber],
        });
        const result = results?.[0];
        if (!result || result.frameId !== 0 || result.documentId !== candidate.documentId) {
            throw failure('target-stale');
        }
        if (!favoriteCandidateIsCurrent(candidate)) return;
        const snapshot = result.result;
        if (!snapshot || !sameReplyPage(snapshot.url, candidate.url)) throw failure('target-stale');
        const payload = captureLinuxDo(snapshot, '', {
            intent: 'favorite',
            reply: { id: candidate.postNumber },
        });
        if (!favoriteCandidateIsCurrent(candidate)) return;
        feedback = feedbackFor(responseCode(await native.send(createCaptureEnvelope(payload))));
    } catch (error) {
        if (favoriteCandidateIsCurrent(candidate)) {
            feedback = feedbackFor(error?.code ?? 'capture-failed');
        }
    } finally {
        candidate.completed = true;
        favoriteCandidates.delete(key);
    }
    if (feedback) await showFeedback(tabId, feedback);
}

function retirePageSite(siteKey) {
    eachReplyTicket((ticket) => {
        if (ticket.site !== siteKey) return;
        ticket.retired = true;
        replyTickets.delete(ticket.tabId);
    });
    for (const candidate of siteBookmarkCandidates.values()) {
        if (candidate.siteKey === siteKey) candidate.retired = true;
    }
}

function trimReplyTickets() {
    while (replyTickets.size > REPLY_TICKET_LIMIT) {
        replyTickets.delete(replyTickets.keys().next().value);
    }
}

async function acceptSiteBookmark(message, sender) {
    const tabId = sender?.tab?.id;
    const siteName = String(message?.site ?? '');
    const site = siteBookmarkDefinition(siteName);
    const candidateId = String(message?.candidateId ?? '');
    const objectId = String(message?.objectId ?? '');
    const url = String(message?.url ?? '');
    const validObjectId =
        siteName === 'x.com' || siteName === 'v2ex.com'
            ? /^\d{1,32}$/u.test(objectId)
            : /^[\w-]{6,32}$/u.test(objectId);
    if (!site || !Number.isSafeInteger(tabId)) return;
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0) return;
    if (!sender.documentId || !site.page.test(url) || !sameReplyPage(sender.url, url)) return;
    if (!/^[A-Za-z0-9_-]{1,64}$/u.test(candidateId) || !validObjectId) return;

    const key = [tabId, sender.documentId, candidateId].join(':');
    if (seenSiteBookmarkCandidates.has(key)) return;
    seenSiteBookmarkCandidates.add(key);
    if (seenSiteBookmarkCandidates.size > FAVORITE_CANDIDATE_LIMIT) {
        seenSiteBookmarkCandidates.delete(seenSiteBookmarkCandidates.values().next().value);
    }
    const candidate = {
        key,
        tabId,
        documentId: String(sender.documentId),
        siteKey: site.key,
        siteName,
        objectId,
        url,
        candidateId,
        retired: false,
        completed: false,
    };
    siteBookmarkCandidates.set(key, candidate);

    let feedback = null;
    try {
        const config = await readLinkageConfig();
        if (!siteBookmarkCandidateIsCurrent(candidate) || !config) return;
        const granted = await grantedOnce(site);
        const blocked = autoCaptureBlock({ config, site: siteName, granted, paired: true });
        if (['disabled', 'excluded', 'not-granted', 'unverified'].includes(blocked)) return;
        if (blocked) throw failure(blocked);

        const statusRequest = createStatusEnvelope();
        const status = await native.send(statusRequest);
        if (!validPairingStatus(status, statusRequest.id)) throw failure('pairing-rejected');
        if (!siteBookmarkCandidateIsCurrent(candidate)) return;

        const currentConfig = await readLinkageConfig();
        if (!currentConfig || !granted || !(await grantedOnce(site))) {
            throw failure('not-authorized');
        }
        const stillAllowed = autoCaptureBlock({
            config: currentConfig,
            site: siteName,
            granted: true,
            paired: true,
        });
        if (stillAllowed) return;

        const verified = await chrome.scripting.executeScript({
            target: { tabId, documentIds: [candidate.documentId], allFrames: false },
            func: confirmedBookmarkReader(siteName),
            args: [candidate.objectId, candidate.candidateId],
        });
        const state = verified?.[0];
        const verifiedObjectId = confirmedBookmarkObjectId(siteName, state?.result);
        if (
            !state ||
            state.frameId !== 0 ||
            state.documentId !== candidate.documentId ||
            !state.result?.saved ||
            verifiedObjectId !== candidate.objectId ||
            !sameReplyPage(state.result.url, candidate.url)
        ) {
            throw failure('bookmark-unconfirmed');
        }
        if (!siteBookmarkCandidateIsCurrent(candidate)) return;

        const readPage = bookmarkPageReader(siteName);
        const [pageResult] = await chrome.scripting.executeScript({
            target: { tabId, documentIds: [candidate.documentId], allFrames: false },
            func: readPage,
            args: siteName === YOUTUBE_BOOKMARK_SITE.site ? [] : ['parent'],
        });
        const pageObjectId = bookmarkPageObjectId(siteName, pageResult?.result);
        if (
            !pageResult ||
            pageResult.frameId !== 0 ||
            pageResult.documentId !== candidate.documentId ||
            !pageResult.result ||
            pageObjectId !== candidate.objectId ||
            !sameReplyPage(pageResult.result.url, candidate.url)
        ) {
            throw failure('target-stale');
        }
        if (!siteBookmarkCandidateIsCurrent(candidate)) return;

        const payload = captureBookmark(siteName, pageResult.result);
        feedback = feedbackFor(responseCode(await native.send(createCaptureEnvelope(payload))));
    } catch (error) {
        if (siteBookmarkCandidateIsCurrent(candidate)) {
            feedback = feedbackFor(error?.code ?? 'capture-failed');
        }
    } finally {
        candidate.completed = true;
        siteBookmarkCandidates.delete(key);
    }
    if (feedback) await showFeedback(tabId, feedback);
}

function readConfirmedXBookmark(objectId) {
    const match = location.pathname.match(/^\/[^/]+\/status\/(\d+)/u);
    const link = [...document.querySelectorAll('a[href*="/status/"]')].find(
        (candidate) => candidate.href.match(/\/status\/(\d+)/u)?.[1] === objectId
    );
    const card =
        link?.closest('[data-testid="tweet"]') ??
        link?.closest('li') ??
        link?.closest('article') ??
        null;
    const saved = [...(card?.querySelectorAll('button, [role="button"]') ?? [])].some((button) => {
        const testId = button.getAttribute('data-testid') ?? '';
        const label = [testId, button.getAttribute('aria-label'), button.title].join(' ');
        if (!/bookmark|书签|收藏/iu.test(label)) return false;

        const pressed = button.getAttribute('aria-pressed');
        if (pressed === 'true' || testId === 'removeBookmark') return true;
        if (pressed === 'false') return false;
        return /remove bookmark|unbookmark|bookmarked|\bsaved\b|已加入书签|已收藏|取消收藏|移除书签/iu.test(
            label
        );
    });
    return {
        url: location.href,
        objectId: match?.[1] ?? null,
        saved: match?.[1] === objectId && saved,
    };
}

function readConfirmedYouTubeBookmark(videoId, candidateId) {
    const currentUrl = new URL(location.href);
    const currentVideoId =
        currentUrl.origin === 'https://www.youtube.com' && currentUrl.pathname === '/watch'
            ? currentUrl.searchParams.get('v')
            : null;
    const watchLaterOptions = [
        ...document.querySelectorAll(
            'button, [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="option"], tp-yt-paper-item'
        ),
    ].filter((control) =>
        /watch later|\u7a0d\u540e\u89c2\u770b|\u7a0d\u5f8c\u89c0\u770b/iu.test(
            [control.getAttribute('aria-label'), control.getAttribute('title'), control.textContent]
                .filter(Boolean)
                .join(' ')
        )
    );
    const selectedLabel =
        /remove from watch later|remove watch later|saved to watch later|\u5df2\u4ece\u7a0d\u540e\u89c2\u770b\u79fb\u9664|\u5df2\u4fdd\u5b58\u5230\u7a0d\u540e\u89c2\u770b|\bselected\b|\u5df2\u9009\u4e2d|\u5df2\u9078\u4e2d|\u5df2\u9009\u62e9|\u5df2\u9078\u64c7/iu;
    const unselectedLabel =
        /save to watch later|add to watch later|\u4fdd\u5b58\u5230\u7a0d\u540e\u89c2\u770b|\u6dfb\u52a0\u5230\u7a0d\u540e\u89c2\u770b|\bnot selected\b|\u672a\u9009\u4e2d|\u672a\u9078\u4e2d|\u672a\u9009\u62e9|\u672a\u9078\u64c7/iu;
    const isSaved = (control) => {
        const checked =
            control.getAttribute('aria-checked') ??
            control.getAttribute('aria-pressed') ??
            control.getAttribute('aria-selected') ??
            null;
        const label =
            [control.getAttribute('aria-label'), control.getAttribute('title'), control.textContent]
                .filter(Boolean)
                .join(' ');
        if (unselectedLabel.test(label)) return false;
        if (selectedLabel.test(label)) return true;
        return checked === 'true';
    };
    const visibleSaved = watchLaterOptions.some(isSaved);
    let markerSaved = false;
    if (!visibleSaved && currentVideoId === videoId) {
        try {
            const marker = JSON.parse(
                window.sessionStorage?.getItem('touchai:youtube:watch-later-confirmed') ?? 'null'
            );
            markerSaved =
                marker?.videoId === videoId &&
                marker?.candidateId === candidateId &&
                marker?.url &&
                new URL(marker.url).pathname === currentUrl.pathname &&
                Number.isFinite(marker.confirmedAt) &&
                Date.now() - marker.confirmedAt <= 20_000;
        } catch {
            markerSaved = false;
        }
    }
    return {
        url: location.href,
        videoId: currentVideoId,
        saved: currentVideoId === videoId && (visibleSaved || markerSaved),
    };
}

function readConfirmedV2exBookmark(topicId) {
    const current = location.pathname.match(/^\/t\/(\d+)(?:[/?#].*)?$/u);
    let saved = false;
    for (const link of document.querySelectorAll('a[href]')) {
        let parsed;
        try {
            parsed = new URL(link.href, location.href);
        } catch {
            continue;
        }
        const match = parsed.pathname.match(/^\/(favorite|unfavorite)\/topic\/(\d+)(?:[/?#].*)?$/u);
        if (match?.[1] === 'unfavorite' && match[2] === topicId) {
            saved = true;
            break;
        }
    }
    return {
        url: location.href,
        topicId: current?.[1] ?? null,
        saved: current?.[1] === topicId && saved,
    };
}

function confirmedBookmarkReader(siteName) {
    if (siteName === YOUTUBE_BOOKMARK_SITE.site) return readConfirmedYouTubeBookmark;
    if (siteName === 'v2ex.com') return readConfirmedV2exBookmark;
    return readConfirmedXBookmark;
}

function confirmedBookmarkObjectId(siteName, result) {
    if (siteName === YOUTUBE_BOOKMARK_SITE.site) return result?.videoId;
    if (siteName === 'v2ex.com') return result?.topicId;
    return result?.objectId;
}

function bookmarkPageReader(siteName) {
    if (siteName === YOUTUBE_BOOKMARK_SITE.site) return readYouTubePage;
    if (siteName === 'v2ex.com') return readV2exPage;
    return readXPage;
}

function bookmarkPageObjectId(siteName, result) {
    if (siteName === YOUTUBE_BOOKMARK_SITE.site) return locateYouTube(result?.url)?.videoId;
    if (siteName === 'v2ex.com') return locateV2ex(result?.url)?.topicId;
    return result?.statusId;
}

function captureBookmark(siteName, result) {
    if (siteName === YOUTUBE_BOOKMARK_SITE.site) {
        return captureYouTube(result, '', { intent: 'parent' });
    }
    if (siteName === 'v2ex.com') return captureV2ex(result, '', { intent: 'parent' });
    return captureX(result, '', { intent: 'parent' });
}

async function acceptReplyTarget(message, sender) {
    const site = replySiteByKey(message?.site);
    const tabId = sender?.tab?.id;
    const token = String(message?.token ?? '');
    const identity = String(message?.id ?? '');
    const url = String(message?.url ?? '');
    if (!site || !Number.isSafeInteger(tabId) || !Number.isSafeInteger(sender?.frameId)) return;
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0) return;
    if (!sender.documentId || typeof sender.url !== 'string') return;
    if (!sameReplyPage(sender.url, url) || !site.page.test(url)) return;
    if (token.length > REPLY_TOKEN_CHARS || !/^[A-Za-z0-9_-]{1,64}$/u.test(identity)) return;
    if (identity.length > REPLY_ID_CHARS) return;
    if (!replySiteFor(sender.url)) return;
    // One top document keeps only the newest reply, so an older right-click cannot save.
    for (const ticket of [...replyTickets.values(), ...replyInFlight]) {
        if (ticket.tabId === tabId && ticket.documentId === sender.documentId) {
            ticket.retired = true;
        }
    }
    // A permission answer comes back late, so what this reply is worth is fixed before asking.
    const candidate = {
        token,
        site: site.key,
        identity: { id: identity },
        url,
        tabId,
        documentId: String(sender.documentId),
        siteGeneration: pageSiteGeneration(site.key),
        order: ++replyOrder,
        retired: false,
        confirmed: false,
    };
    replyTickets.set(tabId, candidate);
    trimReplyTickets();
    if (!(await grantedOnce(site))) {
        candidate.retired = true;
        if (replyTickets.get(tabId) === candidate) replyTickets.delete(tabId);
        return;
    }
    // A grant the user took back meanwhile, or a newer reply, outranks this answer.
    if (
        candidate.retired ||
        replyTickets.get(tabId) !== candidate ||
        candidate.siteGeneration !== pageSiteGeneration(site.key)
    ) {
        return;
    }
    candidate.confirmed = true;
}

/** Only a desktop answer may call a reply saved; every earlier step can still be refused. */
async function saveReply(tab, info) {
    if (!tab?.id) return;
    let feedback;
    let ticket = null;
    try {
        if (info?.frameId !== 0) throw failure('unsupported-frame');
        if (String(info?.selectionText ?? '')) throw failure('reply-has-selection');
        const held = replyTickets.get(tab.id);
        replyTickets.delete(tab.id);
        if (!held?.confirmed) {
            // No grant resolved, so no script was armed: name the step that is missing.
            const site = replySiteFor(info?.pageUrl);
            if (site && !(await grantedOnce(site))) throw failure('not-authorized');
            throw failure('no-reply-target');
        }
        ticket = held;
        replyInFlight.add(ticket);
        const site = replySiteByKey(ticket.site);
        if (!site || !sameReplyPage(info?.pageUrl, ticket.url)) throw failure('no-reply-target');
        if (!(await grantedOnce(site))) throw failure('not-authorized');
        // A grant the user took back while that answer was open means no page may be read.
        if (ticket.retired || pageSiteGeneration(ticket.site) !== ticket.siteGeneration) {
            throw failure('no-reply-target');
        }
        const adapter = adapterFor(ticket.url);
        if (!adapter || !replySiteFor(ticket.url)) throw failure('unsupported-page');
        const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id, documentIds: [ticket.documentId], allFrames: false },
            func: adapter.read,
            args: ['reply', ticket.token],
        });
        const result = results?.[0];
        if (!result || result.frameId !== 0 || result.documentId !== ticket.documentId) {
            throw failure('target-stale');
        }
        if (ticket.retired) throw failure('no-reply-target');
        const snapshot = result.result;
        if (!snapshot || !sameReplyPage(snapshot.url, ticket.url)) throw failure('target-stale');
        const payload = adapter.capture(snapshot, '', { intent: 'reply', reply: ticket.identity });
        const marker = pageSiteGeneration(site.key);
        const granted = await grantedOnce(site);
        if (!granted || marker !== pageSiteGeneration(site.key) || ticket.retired) {
            throw failure('not-authorized');
        }
        const response = await native.send(createCaptureEnvelope(payload));
        feedback = feedbackFor(responseCode(response));
    } catch (error) {
        feedback = feedbackFor(error?.code ?? 'capture-failed');
    } finally {
        if (ticket) replyInFlight.delete(ticket);
    }
    await showFeedback(tab.id, feedback);
}

async function showFeedback(tabId, feedback) {
    const ok = feedback.tone === 'ok';
    await chrome.action.setBadgeBackgroundColor({ tabId, color: ok ? '#2f7d4f' : '#8a5a00' });
    await chrome.action.setBadgeText({ tabId, text: ok ? '✓' : '!' });
    await chrome.action.setTitle({ tabId, title: `TouchAI：${feedback.text}` });
    setTimeout(() => {
        void chrome.action.setBadgeText({ tabId, text: '' });
        void chrome.action.setTitle({ tabId, title: '保存当前对象到 TouchAI' });
    }, 2500);
}
