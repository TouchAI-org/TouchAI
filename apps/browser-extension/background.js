// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { captureLinuxDo, locateLinuxDo } from './src/linuxdo.js';
import { createNativeClient } from './src/native.js';
import { captureNodeSeek, locateNodeSeek, readNodeSeekPage } from './src/nodeseek.js';
import { readLinuxDoPage } from './src/page-reader.js';
import { createCaptureEnvelope, feedbackFor, responseCode } from './src/protocol.js';
import { captureV2ex, locateV2ex, readV2exPage } from './src/v2ex.js';
import { captureX, locateX, readXPage } from './src/x.js';
import { captureYouTube, locateYouTube, readYouTubePage } from './src/youtube.js';

const native = createNativeClient({
    connectNative: (name) => chrome.runtime.connectNative(name),
});
const SAVE_SELECTION = 'touchai-save-selection';
const SAVE_YOUTUBE_TIME = 'touchai-save-time';

const ADAPTERS = [
    { locate: locateLinuxDo, read: readLinuxDoPage, capture: captureLinuxDo },
    { locate: locateNodeSeek, read: readNodeSeekPage, capture: captureNodeSeek },
    { locate: locateV2ex, read: readV2exPage, capture: captureV2ex },
    { locate: locateX, read: readXPage, capture: captureX },
    { locate: locateYouTube, read: readYouTubePage, capture: captureYouTube },
];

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
    });
});

chrome.action.onClicked.addListener((tab) => {
    void saveTab(tab);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === SAVE_SELECTION) {
        void saveTab(tab, info.selectionText ?? '');
        return;
    }
    if (info.menuItemId === SAVE_YOUTUBE_TIME) {
        void saveTab(tab, '', { time: true });
    }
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

async function readSnapshot(tabId, adapter) {
    const [result] = await chrome.scripting.executeScript({
        target: { tabId },
        func: adapter.read,
    });
    return result?.result ?? null;
}

async function saveTab(tab, selectionText = '', options = {}) {
    if (!tab?.id) return;
    let feedback;
    try {
        const adapter = adapterFor(await resolveTabUrl(tab));
        if (!adapter)
            throw Object.assign(new Error('unsupported-page'), {
                code: 'unsupported-page',
            });
        const snapshot = await readSnapshot(tab.id, adapter);
        if (!snapshot) throw Object.assign(new Error('capture-failed'), { code: 'capture-failed' });
        const payload = adapter.capture(snapshot, selectionText, options);
        const response = await native.send(createCaptureEnvelope(payload));
        feedback = feedbackFor(responseCode(response));
    } catch (error) {
        feedback = feedbackFor(error?.code ?? 'capture-failed');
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
