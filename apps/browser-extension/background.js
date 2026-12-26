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
    REPLY_REGISTRATION_SHAPE,
    REPLY_RESET_MESSAGE,
    REPLY_SITES,
    REPLY_TARGET_MESSAGE,
    X_BOOKMARK_SCRIPT,
    replyRegistrationId,
    replySiteByKey,
    replySiteFor,
    sameReplyPage,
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
const SITE_BOOKMARK_MESSAGE = 'touchai-site-bookmark-confirmed';
const SITE_BOOKMARK_RESET_MESSAGE = 'touchai-site-bookmark-reset';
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
const replySiteGenerations = new Map();
const favoriteCandidates = new Map();
const seenFavoriteCandidates = new Set();
const siteBookmarkCandidates = new Map();
const seenSiteBookmarkCandidates = new Set();
let replySync = Promise.resolve();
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
    void queueReplySync();
});

chrome.runtime.onStartup?.addListener(() => {
    void queueReplySync();
});

chrome.permissions?.onAdded?.addListener(() => {
    void queueReplySync();
});

chrome.permissions?.onRemoved?.addListener((permissions) => {
    const removedOrigins = permissions?.origins ?? [];
    const affectedSites = [];
    for (const site of REPLY_SITES) {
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
        bumpReplyGeneration(site.key);
        retireReplySite(site.key);
        affectedSites.push(site);
    }
    if (affectedSites.length === REPLY_SITES.length) {
        void queueReplySync();
    } else {
        for (const site of affectedSites) void queueReplySync(site.key);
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
    const tabs = await chrome.tabs?.query?.({ active: true, lastFocusedWindow: true });
    const tab = tabs?.[0];
    if (!tab?.id) return feedbackFor('capture-failed');
    return saveTab(tab, 'parent');
}

function failure(code) {
    return Object.assign(new Error(code), { code });
}

function replyGeneration(siteKey) {
    if (!replySiteGenerations.has(siteKey)) replySiteGenerations.set(siteKey, 0);
    return replySiteGenerations.get(siteKey);
}

function bumpReplyGeneration(siteKey) {
    replySiteGenerations.set(siteKey, replyGeneration(siteKey) + 1);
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
function queueReplySync(onlySiteKey = null) {
    replySync = replySync
        .then(() => sweepReplyInjection(onlySiteKey))
        .catch((error) => {
            console.warn('touchai: reply injection sweep failed', error);
        });
    return replySync;
}

async function sweepReplyInjection(onlySiteKey) {
    for (const site of REPLY_SITES) {
        if (onlySiteKey && site.key !== onlySiteKey) continue;
        const marker = replyGeneration(site.key);
        const granted = await grantedOnce(site);
        if (replyGeneration(site.key) !== marker) continue;
        if (granted) await armReplySite(site, marker);
        else await disarmReplySite(site);
    }
}

async function armReplySite(site, marker) {
    if (!chrome.scripting?.registerContentScripts) return;
    const registration = REPLY_REGISTRATION_SHAPE(site);
    try {
        await chrome.scripting.registerContentScripts([registration]);
    } catch {
        // The id usually survives a worker reload, so asking to change it is the retry.
        try {
            await chrome.scripting.updateContentScripts([registration]);
        } catch (error) {
            console.warn('touchai: reply script could not be armed', site.key, error);
            return;
        }
    }
    // A permission the user took back while this was open must not leave a live listener.
    if (replyGeneration(site.key) !== marker) return;
    await activateReplyScript(site, marker);
}

async function activateReplyScript(site, marker) {
    // Only tabs of the origin the user granted are candidates, so no tabs permission is needed.
    for (const tabId of await candidateTabIds(site.origin)) {
        if (replyGeneration(site.key) !== marker) return;
        const documentId = await pinnedTopDocument(tabId, site.origin);
        if (!documentId || replyGeneration(site.key) !== marker) continue;
        try {
            await chrome.scripting.executeScript({
                target: { tabId, documentIds: [documentId] },
                files: REPLY_REGISTRATION_SHAPE(site).js,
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

async function disarmReplySite(site) {
    bumpReplyGeneration(site.key);
    retireReplySite(site.key);
    const id = replyRegistrationId(site.key);
    try {
        // The list says whether this id stands, so a never-granted site asks for nothing.
        const held = await chrome.scripting?.getRegisteredContentScripts?.({ ids: [id] });
        // An unreadable list still gets the removal, because a live registration keeps injecting.
        if (!Array.isArray(held) || held.length) {
            await chrome.scripting?.unregisterContentScripts?.({ ids: [id] });
        }
    } catch (error) {
        console.warn('touchai: reply script could not be unarmed', site.key, error);
    } finally {
        // Removing a script never clears a page it already entered, so the page is always told.
        await notifyReplyReset(site);
    }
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
async function notifyReplyReset(site) {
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
        if (site.key === 'x') {
            try {
                await chrome.tabs.sendMessage(tabId, {
                    type: SITE_BOOKMARK_RESET_MESSAGE,
                    site: 'x.com',
                });
            } catch {
                // The X bookmark listener may not be injected in this tab.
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

function retireReplySite(siteKey) {
    eachReplyTicket((ticket) => {
        if (ticket.site !== siteKey) return;
        ticket.retired = true;
        replyTickets.delete(ticket.tabId);
    });
}

function trimReplyTickets() {
    while (replyTickets.size > REPLY_TICKET_LIMIT) {
        replyTickets.delete(replyTickets.keys().next().value);
    }
}

async function acceptSiteBookmark(message, sender) {
    const tabId = sender?.tab?.id;
    const site = String(message?.site ?? '') === 'x.com' ? replySiteByKey('x') : null;
    const candidateId = String(message?.candidateId ?? '');
    const objectId = String(message?.objectId ?? '');
    const url = String(message?.url ?? '');
    if (!site || site.key !== 'x' || !Number.isSafeInteger(tabId)) return;
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0) return;
    if (!sender.documentId || !site.page.test(url) || !sameReplyPage(sender.url, url)) return;
    if (!/^[A-Za-z0-9_-]{1,64}$/u.test(candidateId) || !/^\d{1,32}$/u.test(objectId)) return;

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
        objectId,
        url,
        retired: false,
        completed: false,
    };
    siteBookmarkCandidates.set(key, candidate);

    let feedback = null;
    try {
        const config = await readLinkageConfig();
        if (!siteBookmarkCandidateIsCurrent(candidate) || !config) return;
        const granted = await grantedOnce(site);
        const blocked = autoCaptureBlock({ config, site: 'x.com', granted, paired: true });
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
            site: 'x.com',
            granted: true,
            paired: true,
        });
        if (stillAllowed) return;

        const verified = await chrome.scripting.executeScript({
            target: { tabId, documentIds: [candidate.documentId], allFrames: false },
            func: readConfirmedXBookmark,
            args: [candidate.objectId],
        });
        const state = verified?.[0];
        if (
            !state ||
            state.frameId !== 0 ||
            state.documentId !== candidate.documentId ||
            !state.result?.saved ||
            state.result.objectId !== candidate.objectId ||
            !sameReplyPage(state.result.url, candidate.url)
        ) {
            throw failure('bookmark-unconfirmed');
        }
        if (!siteBookmarkCandidateIsCurrent(candidate)) return;

        const [pageResult] = await chrome.scripting.executeScript({
            target: { tabId, documentIds: [candidate.documentId], allFrames: false },
            func: readXPage,
            args: ['parent'],
        });
        if (
            !pageResult ||
            pageResult.frameId !== 0 ||
            pageResult.documentId !== candidate.documentId ||
            !pageResult.result ||
            pageResult.result.statusId !== candidate.objectId ||
            !sameReplyPage(pageResult.result.url, candidate.url)
        ) {
            throw failure('target-stale');
        }
        if (!siteBookmarkCandidateIsCurrent(candidate)) return;

        const payload = captureX(pageResult.result, '', { intent: 'parent' });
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
        siteGeneration: replyGeneration(site.key),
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
        candidate.siteGeneration !== replyGeneration(site.key)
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
        if (ticket.retired || replyGeneration(ticket.site) !== ticket.siteGeneration) {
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
        const marker = replyGeneration(site.key);
        const granted = await grantedOnce(site);
        if (!granted || marker !== replyGeneration(site.key) || ticket.retired) {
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
