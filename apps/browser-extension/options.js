// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { autoCaptureBlock } from './src/auto-gate.js';
import { createConfigStore, KNOWLEDGE_SITES } from './src/config.js';
import { createNativeClient } from './src/native.js';
import { createStatusEnvelope } from './src/protocol.js';
import {
    allWebsitesGranted,
    grantedSites,
    requestAllWebsites,
    watchPermissionChanges,
} from './src/site-access.js';

const SITE_LABELS = {
    'linux.do': 'Linux.do',
    'nodeseek.com': 'NodeSeek',
    'v2ex.com': 'V2EX',
    'x.com': 'X',
    'youtube.com': 'YouTube',
};

const LINK_TEXT = {
    disabled: '总开关已关闭',
    excluded: '已排除',
    'not-granted': '未授权',
    'not-paired': '未验证',
    unverified: '未验证',
    'unknown-site': '未验证',
};

const store = createConfigStore({ area: chrome.storage.local });
const body = document.getElementById('sites');
const statusLine = document.getElementById('status');
const master = document.getElementById('enabled');
const retry = document.getElementById('retry');
const pair = document.getElementById('pair');
const pairStatus = document.getElementById('pair-status');
const websiteAccess = document.getElementById('request-all-websites');
const accessStatus = document.getElementById('access-status');
const saveCurrent = document.getElementById('save-current');
const saveStatus = document.getElementById('save-status');
const rows = new Map();
const native = createNativeClient({
    connectNative: (name) => chrome.runtime.connectNative(name),
});
// null means the browser has not answered, which is never drawn as a grant.
let authorized = null;
let allWebsiteAccess = null;
let grantQuery = 0;
let requestingWebsiteAccess = false;
let savingPage = false;
let paired = null;
let pairing = false;
// Only the newest save may speak for the notice line, and only its own concern may clear it.
let action = 0;
// A retry owns its own verdict, so a read the page stopped waiting for says nothing.
let readQuery = 0;
// Each worry keeps its own line, so answering one cannot wipe a second that is still open.
const worries = { read: '', save: '', grant: '' };
let latest = '';

function cell(text) {
    const node = document.createElement('span');
    node.textContent = text;
    return node;
}

function labelledCheck(siteName) {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'site-checkbox';
    const label = document.createElement('label');
    label.className = 'checkbox-label';
    const labelText = document.createElement('span');
    labelText.className = 'checkbox-text';
    labelText.textContent = `排除 ${siteName}`;
    label.append(input, labelText);
    const wrapper = document.createElement('span');
    wrapper.className = 'site-exclusion';
    wrapper.append(label);
    return { wrapper, input };
}

function buildRows() {
    body.textContent = '';
    for (const site of KNOWLEDGE_SITES) {
        const siteName = SITE_LABELS[site] ?? site;
        const name = cell(siteName);
        name.className = 'site-name';
        const exclude = labelledCheck(siteName);
        const authState = document.createElement('span');
        const auth = document.createElement('span');
        auth.className = 'site-state';
        auth.append(authState);
        const link = cell('');
        link.className = 'site-link';
        const row = document.createElement('li');
        row.className = 'site-row';
        row.append(name, auth, exclude.wrapper, link);
        exclude.input.addEventListener('change', () => void applyExclusions());
        rows.set(site, { auth: authState, exclude: exclude.input, link: link });
        body.append(row);
    }
}

function excludedNow() {
    return KNOWLEDGE_SITES.filter((site) => rows.get(site).exclude.checked);
}

function applyExclusions() {
    return apply({ excludedSites: excludedNow() });
}

function render() {
    const config = store.get();
    // Until storage answers, the switch and the list are unknown, never off or empty.
    const readable = store.known();
    const missing = [];
    if (!readable) missing.push('设置');
    if (authorized === null) missing.push('授权状态');
    if (allWebsiteAccess === null) missing.push('全站权限');
    master.disabled = !readable;
    master.indeterminate = !readable;
    master.checked = readable && config.enabled;
    retry.hidden = missing.length === 0;
    retry.textContent = '重试' + missing.join('和');
    pair.disabled = pairing;
    pairStatus.textContent = paired === true ? '已连接' : paired === false ? '未连接' : '未检查';
    pairStatus.className =
        'connection-status ' +
        (paired === true
            ? 'connection-online'
            : paired === false
              ? 'connection-offline'
              : 'connection-unknown');
    websiteAccess.disabled = requestingWebsiteAccess || allWebsiteAccess === true;
    websiteAccess.hidden = allWebsiteAccess === true;
    websiteAccess.textContent = requestingWebsiteAccess ? '正在授权' : '允许所有网站';
    accessStatus.textContent =
        allWebsiteAccess === null ? '未知' : allWebsiteAccess ? '已授权' : '未授权';
    accessStatus.className =
        'status-pill ' +
        (allWebsiteAccess === null
            ? 'status-unknown'
            : allWebsiteAccess
              ? 'status-granted'
              : 'status-pending');
    saveCurrent.disabled = savingPage;
    for (const site of KNOWLEDGE_SITES) {
        const row = rows.get(site);
        if (!row) continue;
        const granted = authorized?.has(site) === true;
        const unknown = authorized === null;
        row.auth.textContent = unknown ? '未知' : granted ? '已授权' : '未授权';
        row.auth.className = (unknown ? 'unknown' : granted ? 'granted' : 'pending') + ' site-auth';
        row.exclude.disabled = !readable;
        row.exclude.indeterminate = !readable;
        row.exclude.checked = readable && config.excludedSites.includes(site);
        const reason = autoCaptureBlock({ config, site, granted, paired: paired === true });
        row.link.textContent = !readable
            ? '未知'
            : unknown || !reason
              ? '未验证'
              : reason === 'not-paired' && paired === null
                ? '未检查'
                : LINK_TEXT[reason];
    }
}

function paintStatus() {
    statusLine.textContent = worries.read || worries.save || worries.grant || latest;
}

function note(worry, text) {
    worries[worry] = text;
    paintStatus();
}

// A worry ends when the thing it waits for happens, and the next open one shows again.
function endWorry(worry) {
    if (!worries[worry]) return;
    worries[worry] = '';
    paintStatus();
}

function say(text) {
    latest = text;
    paintStatus();
}

async function refreshGrants({ drop = false } = {}) {
    const query = ++grantQuery;
    // A re-query means the browser no longer stands by either answer the page is showing.
    if (drop && (authorized !== null || allWebsiteAccess !== null)) {
        authorized = null;
        allWebsiteAccess = null;
        render();
    }
    const siteCheck = grantedSites(chrome.permissions).then(
        (sites) => {
            if (query !== grantQuery) return;
            authorized = new Set(sites);
            render();
        },
        () => {
            if (query !== grantQuery) return;
            authorized = null;
            render();
        }
    );
    const allWebsiteCheck = allWebsitesGranted(chrome.permissions).then(
        (granted) => {
            if (query !== grantQuery) return;
            allWebsiteAccess = granted;
            render();
        },
        () => {
            if (query !== grantQuery) return;
            allWebsiteAccess = null;
            render();
        }
    );
    await Promise.all([siteCheck, allWebsiteCheck]);
    if (query !== grantQuery) return;
    if (authorized === null || allWebsiteAccess === null) {
        note('grant', '授权状态读不到，请重试');
    } else {
        endWorry('grant');
    }
    render();
}

async function apply(patch) {
    const current = (action += 1);
    const outcome = store.update(store.revision(), patch);
    if (!outcome.ok) {
        render();
        if (outcome.reason === 'unknown') note('read', '设置读不到，先重试');
        else note('save', outcome.reason === 'stale' ? '设置刚被改动，请重试' : '这项设置不被支持');
        return;
    }
    const settled = await store.flush();
    if (current !== action) return;
    render();
    if (settled.saved === true) {
        endWorry('read');
        endWorry('save');
        say('已保存');
    } else if (settled.saved === null) {
        note('save', '这次改动已被别处或更晚的改动取代');
    } else if (settled.readable === false) {
        note('read', '保存结果读不到，请重试');
    } else {
        note('save', '未能确认保存，已显示当前设置');
    }
}

async function grantAllWebsites() {
    if (allWebsiteAccess === true || requestingWebsiteAccess) return;
    requestingWebsiteAccess = true;
    render();
    try {
        await requestAllWebsites(chrome.permissions, { userGesture: true });
    } catch (error) {
        note('grant', error.code === 'requires-gesture' ? '请点击授权按钮' : '授权失败');
    } finally {
        requestingWebsiteAccess = false;
        render();
    }
    await refreshGrants();
}

async function saveCurrentPage() {
    if (savingPage) return;
    savingPage = true;
    saveCurrent.textContent = '正在保存';
    saveCurrent.className = 'save-current';
    render();
    try {
        const feedback = await chrome.runtime.sendMessage({ type: 'touchai-save-current-page' });
        const success = feedback?.tone === 'ok';
        const message = typeof feedback?.text === 'string' ? feedback.text : '未保存';
        saveCurrent.textContent = message;
        saveCurrent.className = success ? 'save-current success' : 'save-current failure';
        saveStatus.textContent = message;
    } catch (error) {
        console.warn('touchai: popup save failed', error);
        saveCurrent.textContent = '未保存';
        saveCurrent.className = 'save-current failure';
        saveStatus.textContent = '未保存';
    } finally {
        savingPage = false;
        render();
    }
}

async function checkPairing() {
    pairing = true;
    paired = null;
    render();
    try {
        const request = createStatusEnvelope();
        const response = await native.send(request);
        if (
            response?.v !== 1 ||
            response.id !== request.id ||
            response.ok !== true ||
            Object.hasOwn(response, 'itemId')
        ) {
            throw new Error('pairing-rejected');
        }
        paired = true;
        endWorry('save');
        say('TouchAI 已连接');
    } catch (error) {
        paired = false;
        note(
            'save',
            error?.code === 'bridge-config-missing' ? '请先在 TouchAI 设置连接' : 'TouchAI 未连接'
        );
    } finally {
        pairing = false;
        render();
    }
}

async function readConfig() {
    const query = ++readQuery;
    render();
    try {
        await store.load();
    } catch {
        // The store, not this one call, says whether the page may read at all.
    }
    if (query !== readQuery) return;
    if (store.known()) endWorry('read');
    else note('read', '设置读不到，请重试');
    render();
}

async function retryReads() {
    // Retrying asks for a status again; it never asks the user to authorise a second time.
    const again = [];
    if (!store.known()) again.push(readConfig());
    if (authorized === null || allWebsiteAccess === null) again.push(refreshGrants());
    await Promise.all(again);
}

async function init() {
    buildRows();
    master.addEventListener('change', () => void apply({ enabled: master.checked }));
    websiteAccess.addEventListener('click', () => void grantAllWebsites());
    saveCurrent.addEventListener('click', () => void saveCurrentPage());
    retry.addEventListener('click', () => void retryReads());
    pair.addEventListener('click', () => void checkPairing());
    store.watch((config, reason) => {
        render();
        if (reason === 'unreadable') note('read', '设置读不到，请重试');
        else if (reason === 'readable') endWorry('read');
        else {
            endWorry('read');
            say('设置已在别处改动，页面已跟上');
        }
    });
    watchPermissionChanges(chrome.permissions, () => void refreshGrants({ drop: true }));
    const grants = refreshGrants();
    await readConfig();
    await grants;
}

void init();
