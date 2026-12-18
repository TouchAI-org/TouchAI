// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { autoCaptureBlock } from './src/auto-gate.js';
import { createConfigStore, KNOWLEDGE_SITES } from './src/config.js';
import { createNativeClient } from './src/native.js';
import { createStatusEnvelope } from './src/protocol.js';
import { grantedSites, requestSite, watchPermissionChanges } from './src/site-access.js';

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
const rows = new Map();
const native = createNativeClient({
    connectNative: (name) => chrome.runtime.connectNative(name),
});
// null means the browser has not answered, which is never drawn as a grant.
let authorized = null;
let grantQuery = 0;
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
    const node = document.createElement('td');
    node.textContent = text;
    return node;
}

function labelledCheck(text) {
    const td = document.createElement('td');
    const input = document.createElement('input');
    input.type = 'checkbox';
    const label = document.createElement('label');
    label.append(input, document.createTextNode(text));
    td.append(label);
    return { td, input };
}

function buildRows() {
    body.textContent = '';
    for (const site of KNOWLEDGE_SITES) {
        const exclude = labelledCheck(' 排除');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = '申请授权';
        button.addEventListener('click', () => void grant(site));
        const authState = document.createElement('span');
        const auth = document.createElement('td');
        auth.append(authState, button);
        const row = document.createElement('tr');
        row.append(cell(SITE_LABELS[site] ?? site), auth, exclude.td, cell(''));
        exclude.input.addEventListener('change', () => void applyExclusions());
        rows.set(site, { auth: authState, exclude: exclude.input, link: row.children[3], button });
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
    master.disabled = !readable;
    master.indeterminate = !readable;
    master.checked = readable && config.enabled;
    retry.hidden = missing.length === 0;
    retry.textContent = `重试${missing.join('和')}`;
    pair.disabled = pairing;
    pairStatus.textContent = paired === true ? '已连接' : paired === false ? '未连接' : '未检查';
    for (const site of KNOWLEDGE_SITES) {
        const row = rows.get(site);
        if (!row) continue;
        const granted = authorized?.has(site) === true;
        const unknown = authorized === null;
        row.auth.textContent = unknown ? '未知' : granted ? '已授权' : '未授权';
        row.auth.className = unknown ? 'unknown' : granted ? 'granted' : 'pending';
        row.button.disabled = granted;
        row.button.hidden = granted;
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
    // A re-query means the browser no longer stands by the answer the page is showing.
    if (drop && authorized !== null) {
        authorized = null;
        render();
    }
    let sites;
    try {
        sites = await grantedSites(chrome.permissions);
    } catch {
        if (query !== grantQuery) return;
        authorized = null;
        render();
        note('grant', '授权状态读不到，请重试');
        return;
    }
    if (query !== grantQuery) return;
    authorized = new Set(sites);
    endWorry('grant');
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

async function grant(site) {
    // The site row and the next status read speak for the answer, so this writes no verdict.
    try {
        await requestSite(chrome.permissions, site, { userGesture: true });
    } catch (error) {
        note('grant', error.code === 'unknown-site' ? '这个站点不在列表里' : '请点击按钮申请授权');
        return;
    }
    await refreshGrants();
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
    if (authorized === null) again.push(refreshGrants());
    await Promise.all(again);
}

async function init() {
    buildRows();
    master.addEventListener('change', () => void apply({ enabled: master.checked }));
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
