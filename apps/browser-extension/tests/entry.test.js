// Copyright (c) 2026. 千诚. Licensed under GPL v3

import assert from 'node:assert/strict';
import vm from 'node:vm';
import { after, describe, it } from 'node:test';

import { CONFIG_KEY } from '../src/config.js';

const realSetTimeout = globalThis.setTimeout.bind(globalThis);
const realClearTimeout = globalThis.clearTimeout.bind(globalThis);
const timers = [];

// Chrome serializes the reader without its module closure, so the harness runs it in a
// context that only has what a page offers.
function runInPage(func, args, page) {
    const context = vm.createContext({
        Element: class Element {},
        document: page.document,
        location: {
            href: page.url,
            pathname: new URL(page.url).pathname,
            hash: new URL(page.url).hash,
        },
        window: { getSelection: () => page.selection ?? null },
    });
    const call = args.map((value) => JSON.stringify(value)).join(', ');
    return vm.runInContext(`(${func.toString()})(${call})`, context);
}

function field() {
    return { marker: 'field' };
}

function linuxDoPost({ number, text, author, inField = false }) {
    const inside = inField ? field() : null;
    const post = {
        id: `post_${number}`,
        querySelector: (selector) => {
            if (selector === '.cooked') return { innerText: text };
            if (selector === '.username') return { textContent: author };
            return null;
        },
        closest: (selector) => {
            if (selector.includes('textarea') || selector.includes('contenteditable')) {
                return inside;
            }
            return selector.includes('post_') ? post : null;
        },
    };
    return post;
}

function linuxDoPage({ posts, title = '如何区分主题书签和回复书签' }) {
    const byId = new Map(posts.map((post) => [`#${post.id}`, post]));
    return {
        url: 'https://linux.do/t/topic/1234',
        document: {
            title: 'LINUX DO',
            querySelector: (selector) => {
                if (selector.startsWith('#post_')) return byId.get(selector) ?? null;
                if (selector === '#topic-title h1') return { textContent: title };
                return null;
            },
            querySelectorAll: () => [],
        },
    };
}

function v2exReply({ number, text, author, inField = false }) {
    const inside = inField ? field() : null;
    const reply = {
        id: `r_${number}`,
        getAttribute: () => null,
        querySelector: (selector) => {
            if (selector === '.reply_content') return { innerText: text };
            if (selector === 'a[href^="/member/"]') return { textContent: author };
            return null;
        },
        closest: (selector) => {
            if (selector.includes('textarea') || selector.includes('contenteditable')) {
                return inside;
            }
            return selector.includes('r_') || selector.includes('data-reply-id') ? reply : null;
        },
    };
    return reply;
}

function v2exPage({
    url = 'https://www.v2ex.com/t/1234',
    replies = [],
    body = '主楼正文',
    title = '主题',
    topicNodes = [],
}) {
    const byId = new Map(replies.map((reply) => [`#${reply.id}`, reply]));
    const topic = {
        innerText: body,
        contains: (node) => topicNodes.includes(node),
    };
    return {
        url,
        document: {
            title: 'V2EX',
            querySelector: (selector) => {
                if (byId.has(selector)) return byId.get(selector);
                if (selector === 'h1') return { textContent: title };
                if (selector === '.topic_content') return topic;
                return null;
            },
            querySelectorAll: () => [],
        },
    };
}

function nodeSeekFloor({ number, text, author, inField = false }) {
    const inside = inField ? field() : null;
    const floor = {
        id: `floor-${number}`,
        querySelector: (selector) => {
            if (selector === '.discussion-item, .floor-item, [id^="floor"]') return null;
            if (selector === '.discussion-content, .post-content') return { innerText: text };
            if (selector.includes('/space/')) return { textContent: author };
            if (selector === 'a.floor-link-wrapper') {
                return { href: `https://www.nodeseek.com/post-42-1#floor-${number}` };
            }
            if (selector === 'a[href*="#"]') {
                return { href: `https://www.nodeseek.com/post-42-1#floor-${number}` };
            }
            return null;
        },
        closest: (selector) => {
            if (selector.includes('textarea') || selector.includes('contenteditable')) {
                return inside;
            }
            return selector.includes('floor') || selector.includes('discussion-item')
                ? floor
                : null;
        },
    };
    return floor;
}

function nodeSeekPage({ topicBody = '首帖', floors = [] }) {
    return {
        url: 'https://www.nodeseek.com/post-42-1',
        document: {
            title: 'NodeSeek',
            querySelector: (selector) => {
                if (selector === 'h1') return { textContent: '配置实践' };
                if (selector === '.post-content' || selector === '.discussion-content') {
                    return { innerText: topicBody };
                }
                if (selector.includes('floor') || selector.includes('discussion-item')) {
                    return floors[0] ?? null;
                }
                return null;
            },
            querySelectorAll: () => [],
        },
    };
}

function xCard({
    statusId,
    handle = 'zhiyu',
    text = null,
    author = '纸屿 @zhiyu',
    inField = false,
}) {
    const inside = inField ? field() : null;
    const byline = { innerText: author };
    const card = {
        querySelector: (selector) => {
            if (selector === '[data-testid="tweetText"]') {
                return text === null ? null : { innerText: text };
            }
            if (selector === '[data-testid="User-Name"]') return byline;
            if (selector === 'a[href*="/status/"]') {
                return { href: `https://x.com/${handle}/status/${statusId}` };
            }
            return null;
        },
        closest: (selector) => {
            if (selector.includes('textarea') || selector.includes('contenteditable')) {
                return inside;
            }
            return selector.includes('tweet') ? card : null;
        },
    };
    // A byline rendered inside a card resolves to that card, as it does in a real page.
    byline.closest = (selector) => (selector.includes('tweet') ? card : null);
    return card;
}

function xPage({
    url,
    cards = [],
    articleBody = null,
    mainText = null,
    pageByline = null,
    articleAuthor = null,
    articleNodes = [],
    articleByline,
    rootCards = [],
}) {
    // A card nested in the read view is contained by it, so containment alone proves nothing.
    const bylineInRoot =
        articleByline !== undefined
            ? articleByline
            : articleAuthor === null
              ? null
              : { innerText: articleAuthor, closest: () => null };
    const root =
        articleBody === null
            ? null
            : {
                  innerText: articleBody,
                  contains: (node) =>
                      articleNodes.includes(node) || rootCards.includes(node) || node === root,
                  querySelector: (selector) =>
                      selector.includes('User-Name') ? bylineInRoot : null,
              };
    const visible = {
        '[data-testid="tweet"]': cards[0] ?? null,
        '[data-testid="twitterArticleReadView"]': root,
        '[data-testid="User-Name"]': pageByline,
        main: mainText === null ? null : { innerText: mainText },
        h1: { textContent: 'X' },
    };
    const document = {
        title: 'X',
        querySelector: (selector) => visible[selector] ?? null,
        querySelectorAll: (selector) => (selector.includes('tweet') ? cards : []),
        body: { querySelector: () => null },
    };
    return { url, document };
}

function youTubePage({
    url,
    currentTime = 0,
    duration = 600,
    adShowing = false,
    live = false,
    hasPlayer = true,
    playerHasVideo = true,
    hasPageVideo = true,
    hasDescription = true,
}) {
    // Only a video the located player itself holds may stand for the addressed video's position.
    const playerVideo = { duration };
    if (playerHasVideo) playerVideo.currentTime = currentTime;
    const pageVideo = hasPageVideo ? { currentTime, duration } : null;
    const playerMedia = playerHasVideo ? playerVideo : null;
    const player = hasPlayer
        ? {
              classList: { contains: (name) => adShowing && name === 'ad-showing' },
              // A player that has mounted no media holds no video element for the reader to clock.
              querySelector: (selector) => (selector === 'video' ? playerMedia : null),
          }
        : null;
    return {
        url,
        playerVideo: player?.querySelector('video') ?? null,
        pageVideo,
        document: {
            title: '从桌面搜索到引用一条资料 - YouTube',
            querySelector: (selector) => {
                if (selector === 'ytd-watch-metadata h1') {
                    return { textContent: '从桌面搜索到引用一条资料' };
                }
                if (selector === '#owner #channel-name a, ytd-channel-name a') {
                    return { textContent: '纸屿工作室' };
                }
                if (selector === '#movie_player') return player;
                if (selector === 'video') return pageVideo;
                if (selector === '.ytp-live-badge:not([hidden])') {
                    return live ? { hidden: false } : null;
                }
                if (selector === '#description-inline-expander') {
                    return hasDescription ? { innerText: '时长 04:00。' } : null;
                }
                return null;
            },
        },
    };
}

function selectionInside({ anchor, focus = anchor, text }) {
    return {
        isCollapsed: false,
        toString: () => text,
        anchorNode: { parentElement: anchor },
        focusNode: { parentElement: focus },
    };
}

const handlers = [];
const executed = [];
const captures = [];
const titles = [];
const tabQueries = [];
let waiting = null;
let page = null;
let listener = null;
let runtimeMessageListener = null;

globalThis.setTimeout = (handler, ms) => {
    const id = realSetTimeout(handler, ms);
    timers.push(id);
    return id;
};
globalThis.clearTimeout = (id) => {
    const index = timers.indexOf(id);
    if (index >= 0) timers.splice(index, 1);
    return realClearTimeout(id);
};

const stored = {};
const configArea = {
    async get(key) {
        return key in stored ? { [key]: structuredClone(stored[key]) } : {};
    },
    async set(items) {
        Object.assign(stored, structuredClone(items));
    },
    onChanged: { addListener: () => {}, removeListener: () => {} },
};

globalThis.chrome = {
    storage: { local: configArea },
    runtime: {
        id: 'touchai-fixture',
        onInstalled: { addListener: () => {} },
        getURL: (file) => 'chrome-extension://touchai-fixture/' + file,
        onMessage: {
            addListener: (handler) => {
                runtimeMessageListener = handler;
            },
        },
        connectNative: () => ({
            onMessage: {
                addListener: (handler) => {
                    listener = handler;
                },
            },
            onDisconnect: { addListener: () => {} },
            postMessage: (envelope) => {
                captures.push(envelope);
                queueMicrotask(() => listener({ v: 1, id: envelope.id, ok: true, itemId: 'kb-1' }));
            },
        }),
    },
    action: {
        onClicked: {
            addListener: (handler) => {
                handlers.push(handler);
            },
        },
        setBadgeBackgroundColor: async () => {},
        setBadgeText: async () => {},
        setTitle: async ({ title }) => {
            titles.push(title);
            waiting?.();
        },
    },
    windows: {
        getLastFocused: async () => ({ id: 42, type: 'normal' }),
    },
    tabs: {
        query: async (query) => {
            tabQueries.push(query);
            if (query?.lastFocusedWindow) return [];
            return [{ id: 7, url: page.url }];
        },
    },
    contextMenus: {
        onClicked: {
            addListener: (handler) => {
                handlers.push(handler);
            },
        },
        removeAll: (done) => done?.(),
        create: () => {},
    },
    scripting: {
        executeScript: async ({ func, args = [] }) => {
            executed.push({ args, source: func.toString() });
            return [{ result: runInPage(func, args, page) }];
        },
    },
};

await import('../background.js');

const actionClicked = handlers[0];
const menuClicked = handlers[1];

after(() => {
    for (const id of timers) realClearTimeout(id);
    timers.length = 0;
});

function start(nextPage) {
    executed.length = 0;
    captures.length = 0;
    titles.length = 0;
    tabQueries.length = 0;
    page = nextPage;
    return new Promise((resolve) => {
        waiting = resolve;
    });
}

async function finish(feedback) {
    await feedback;
    waiting = null;
    return captures.map((envelope) => envelope.payload);
}

async function toolbarSave(nextPage) {
    const feedback = start(nextPage);
    await actionClicked({ id: 7 });
    return finish(feedback);
}

async function popupSave(
    nextPage,
    sender = {
        id: 'touchai-fixture',
        url: 'chrome-extension://touchai-fixture/options.html',
    }
) {
    const completion = start(nextPage);
    const message = new Promise((resolve) => {
        const handled = runtimeMessageListener(
            { type: 'touchai-save-current-page' },
            sender,
            resolve
        );
        if (handled !== true) resolve({ handled: false });
    });
    const response = await message;
    if (response?.handled === false) {
        waiting = null;
        return response;
    }
    await completion;
    waiting = null;
    return response;
}

async function menuSave(nextPage, info) {
    const feedback = start(nextPage);
    await menuClicked(
        { menuItemId: info.menuItemId, selectionText: info.selectionText ?? '' },
        {
            id: 7,
        }
    );
    return finish(feedback);
}

// The page below is a bounded DOM stand-in run in a vm, not Chrome, Edge or a real site.
describe('user decides what gets saved through the entry they used (DOM stand-in)', () => {
    it('user popup focused, when saving the current page, then uses the active normal tab', async () => {
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });

        const feedback = await popupSave(linuxDoPage({ posts: [topic] }));

        assert.deepEqual(feedback, { tone: 'ok', text: '已保存' });
        assert.deepEqual(tabQueries, [{ active: true, windowId: 42 }]);
    });

    it('user saves the active page from the toolbar popup after native confirmation', async () => {
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });
        const reply = linuxDoPost({ number: 15, text: '当前楼层正文', author: '折页' });

        const feedback = await popupSave(linuxDoPage({ posts: [topic, reply] }));

        assert.deepEqual(feedback, { tone: 'ok', text: '已保存' });
        assert.equal(captures.length, 1);
        assert.equal(captures[0].method, 'capture');
        assert.equal(captures[0].payload.target_key, 'topic/whole');
    });

    it('user cannot trigger popup saving from a website page', async () => {
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });

        const feedback = await popupSave(linuxDoPage({ posts: [topic] }), {
            id: 'touchai-fixture',
            url: 'https://linux.do/t/topic/1234',
        });

        assert.deepEqual(feedback, { handled: false });
        assert.equal(captures.length, 0);
        assert.equal(executed.length, 0);
    });

    it('user saving from the toolbar keeps the topic while a reply stays selected', async () => {
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });
        const reply = linuxDoPost({ number: 15, text: '我想单独留下这一条。', author: '折页' });
        const nextPage = linuxDoPage({ posts: [topic, reply] });
        nextPage.selection = selectionInside({
            anchor: reply,
            text: '我想单独留下这一条。',
        });

        const saved = await toolbarSave(nextPage);

        assert.equal(saved.length, 1);
        assert.deepEqual(
            {
                object_key: saved[0].object_key,
                target_key: saved[0].target_key,
                body: saved[0].body,
                coverage: saved[0].coverage,
                open_url: saved[0].open_url,
            },
            {
                object_key: 'topic:1234',
                target_key: 'topic/whole',
                body: '首帖正文',
                coverage: 'full',
                open_url: 'https://linux.do/t/1234',
            }
        );
    });

    it('user saving from the toolbar asks the page for the addressed object', async () => {
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });
        const nextPage = linuxDoPage({ posts: [topic] });

        await toolbarSave(nextPage);

        assert.deepEqual(executed.at(-1).args, ['parent']);
    });

    it('user selecting across two floors is refused instead of widening to one floor', async () => {
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });
        const reply = linuxDoPost({ number: 15, text: '另一楼的补充。', author: '折页' });
        const nextPage = linuxDoPage({ posts: [topic, reply] });
        nextPage.selection = selectionInside({
            anchor: reply,
            focus: topic,
            text: '跨了两楼的选段。',
        });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '跨了两楼的选段。',
        });

        assert.equal(saved.length, 0);
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user selecting inside the reply editor is refused instead of saving the post', async () => {
        const composer = linuxDoPost({ number: 15, text: '', author: '', inField: true });
        const nextPage = linuxDoPage({ posts: [composer] });
        nextPage.selection = selectionInside({ anchor: composer, text: '还没发出去的草稿。' });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '还没发出去的草稿。',
        });

        assert.equal(saved.length, 0);
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user selecting one passage inside one floor keeps that floor', async () => {
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });
        const reply = linuxDoPost({ number: 15, text: '这一楼值得留下。', author: '折页' });
        const nextPage = linuxDoPage({ posts: [topic, reply] });
        nextPage.selection = selectionInside({ anchor: reply, text: '这一楼值得留下。' });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '这一楼值得留下。',
        });

        assert.equal(saved.length, 1);
        assert.equal(saved[0].target_key, 'post:15/whole');
        assert.equal(saved[0].body, '这一楼值得留下。');
        assert.equal(saved[0].coverage, 'excerpt');
    });

    it('user saving a missing X post is refused instead of the first post', async () => {
        const nextPage = xPage({
            url: 'https://x.com/zhiyu/status/77',
            cards: [xCard({ statusId: '42', text: '上面的另一条帖子。', author: '别人 @other' })],
        });

        const saved = await toolbarSave(nextPage);

        assert.equal(saved.length, 0);
        assert.match(titles.at(-1), /没有可保存的正文/u);
    });

    it('user saving a selected X reply keeps the reply and the marked passage', async () => {
        const outer = xCard({ statusId: '42', text: '外层帖子。', author: '别人 @other' });
        const reply = xCard({
            statusId: '77',
            handle: 'other',
            text: '被选中的回复原文。',
            author: '别人 @other',
        });
        const nextPage = xPage({ url: 'https://x.com/zhiyu/status/42', cards: [outer, reply] });
        nextPage.selection = selectionInside({ anchor: reply, text: '被选中的回复原文。' });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '被选中的回复原文。',
        });

        assert.equal(saved.length, 1);
        assert.equal(saved[0].object_key, 'status:77');
        assert.equal(saved[0].open_url, 'https://x.com/other/status/77');
        assert.equal(saved[0].body, '被选中的回复原文。');
    });

    it('user saving an X Article with no article body is refused, not the whole page', async () => {
        const nextPage = xPage({
            url: 'https://x.com/i/article/99',
            mainText: '整页文字，包括导航、推荐和其他人的回复。',
            pageByline: { innerText: '纸屿 @zhiyu' },
        });

        const saved = await toolbarSave(nextPage);

        assert.equal(saved.length, 0);
        assert.match(titles.at(-1), /没有可保存的正文/u);
    });

    it('user saving a video from the toolbar ignores a selected comment', async () => {
        const nextPage = youTubePage({ url: 'https://www.youtube.com/watch?v=abc123def45' });
        nextPage.selection = selectionInside({ anchor: null, text: '评论区的一句话' });

        const saved = await toolbarSave(nextPage);

        assert.equal(saved.length, 1);
        assert.deepEqual(
            {
                object_key: saved[0].object_key,
                target_key: saved[0].target_key,
                body: saved[0].body,
                coverage: saved[0].coverage,
            },
            {
                object_key: 'video:abc123def45',
                target_key: 'video/whole',
                body: '时长 04:00。',
                coverage: 'full',
            }
        );
    });

    it('user asking for this moment saves the current player time', async () => {
        const nextPage = youTubePage({
            url: 'https://www.youtube.com/watch?v=abc123def45',
            currentTime: 90.7,
        });

        const saved = await menuSave(nextPage, { menuItemId: 'touchai-save-time' });

        assert.equal(saved.length, 1);
        assert.equal(saved[0].target_key, 'time:90/whole');
        assert.equal(saved[0].open_url, 'https://www.youtube.com/watch?v=abc123def45&t=90s');
    });

    it('user saving a V2EX topic from the toolbar ignores a selected reply', async () => {
        const reply = v2exReply({ number: 58, text: '这一楼的完整回复。', author: '折页' });
        const nextPage = v2exPage({ replies: [reply] });
        nextPage.selection = selectionInside({ anchor: reply, text: '这一楼的完整回复。' });

        const saved = await toolbarSave(nextPage);

        assert.equal(saved.length, 1);
        assert.equal(saved[0].object_key, 'topic:1234');
        assert.equal(saved[0].target_key, 'topic/whole');
        assert.equal(saved[0].body, '主楼正文');
    });

    it('user opening a reply link still saves the topic from the toolbar', async () => {
        const reply = v2exReply({ number: 58, text: '链接指向的回复。', author: '折页' });
        const nextPage = v2exPage({ replies: [reply] });
        nextPage.url = 'https://www.v2ex.com/t/1234#r_58';

        const saved = await toolbarSave(nextPage);

        assert.equal(saved.length, 1);
        assert.deepEqual(
            {
                object_key: saved[0].object_key,
                target_key: saved[0].target_key,
                body: saved[0].body,
                author: saved[0].author,
                open_url: saved[0].open_url,
                selector_kind: saved[0].selector_kind,
            },
            {
                object_key: 'topic:1234',
                target_key: 'topic/whole',
                body: '主楼正文',
                author: null,
                open_url: 'https://www.v2ex.com/t/1234',
                selector_kind: 'topic',
            },
            'the address hash names no toolbar object, so the topic stays the topic'
        );
    });

    it('user selecting inside that reply keeps the reply id and its author', async () => {
        const reply = v2exReply({ number: 58, text: '链接指向的回复。', author: '折页' });
        const nextPage = v2exPage({ replies: [reply] });
        nextPage.url = 'https://www.v2ex.com/t/1234#r_58';
        nextPage.selection = selectionInside({ anchor: reply, text: '链接指向的回复。' });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '链接指向的回复。',
        });

        assert.equal(saved.length, 1);
        assert.equal(saved[0].target_key, 'reply:58/whole');
        assert.equal(saved[0].author, '折页');
        assert.equal(saved[0].open_url, 'https://www.v2ex.com/t/1234#r_58');
    });

    it('user selecting text across two V2EX replies is refused', async () => {
        const first = v2exReply({ number: 58, text: '第一条回复。', author: '折页' });
        const second = v2exReply({ number: 59, text: '第二条回复。', author: '纸屿' });
        const nextPage = v2exPage({ replies: [first, second] });
        nextPage.selection = selectionInside({
            anchor: first,
            focus: second,
            text: '两条回复连在一起。',
        });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '两条回复连在一起。',
        });

        assert.equal(saved.length, 0);
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user clicking the toolbar keeps the topic while a NodeSeek floor is selected', async () => {
        const floor = nodeSeekFloor({ number: 9, text: '这条补充值得单独留下。', author: '南风' });
        const nextPage = nodeSeekPage({ topicBody: '首帖', floors: [floor] });
        nextPage.selection = selectionInside({ anchor: floor, text: '这条补充值得单独留下。' });

        const saved = await toolbarSave(nextPage);

        assert.equal(saved.length, 1);
        assert.equal(saved[0].object_key, 'post:42');
        assert.equal(saved[0].target_key, 'topic/whole');
        assert.equal(saved[0].body, '首帖');
    });

    it('user selecting one NodeSeek floor keeps that floor link as the saved anchor', async () => {
        const floor = nodeSeekFloor({ number: 9, text: '这条补充值得单独留下。', author: '南风' });
        const nextPage = nodeSeekPage({ topicBody: '首帖', floors: [floor] });
        nextPage.selection = selectionInside({ anchor: floor, text: '这条补充值得单独留下。' });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '这条补充值得单独留下。',
        });

        assert.equal(saved.length, 1);
        assert.equal(saved[0].target_key, 'floor:floor-9/whole');
        assert.equal(saved[0].author, '南风');
    });

    it('user saving by hand ignores the linkage switch and exclusions', async () => {
        stored[CONFIG_KEY] = { enabled: false, excludedSites: ['x.com'] };
        const card = xCard({ statusId: '9001', text: '这条帖子值得留下。' });

        const saved = await toolbarSave(
            xPage({ url: 'https://x.com/zhiyu/status/9001', cards: [card] })
        );
        const selectedPage = xPage({ url: 'https://x.com/zhiyu/status/9001', cards: [card] });
        selectedPage.selection = selectionInside({ anchor: card, text: '值得留下' });
        const excerpt = await menuSave(selectedPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '值得留下',
        });
        stored[CONFIG_KEY] = { enabled: false, excludedSites: ['youtube.com'] };
        const momentPage = youTubePage({
            url: 'https://youtu.be/dQw4w9WgXcQ',
            currentTime: 42,
        });
        const moment = await menuSave(momentPage, { menuItemId: 'touchai-save-time' });

        assert.deepEqual(
            [saved.length, excerpt.length, moment.length],
            [1, 1, 1],
            'user keeps saving by hand whatever the linkage switch says'
        );
        assert.equal(saved[0].object_key, 'status:9001');
        assert.equal(excerpt[0].coverage, 'excerpt');
        assert.equal(moment[0].selector_kind, 'time');
    });

    it('user saving a reply by someone else signs it to that reply', async () => {
        const parent = xCard({
            statusId: '42',
            text: '父帖原话。',
            author: '纸屿 @zhiyu',
        });
        const reply = xCard({
            statusId: '77',
            handle: 'other',
            text: '作者乙的回复原话。',
            author: '作者乙 @other',
        });
        const nextPage = xPage({ url: 'https://x.com/zhiyu/status/42', cards: [parent, reply] });
        nextPage.selection = selectionInside({ anchor: reply, text: '作者乙的回复原话。' });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '作者乙的回复原话。',
        });

        assert.equal(saved.length, 1);
        assert.deepEqual(
            {
                object_key: saved[0].object_key,
                open_url: saved[0].open_url,
                body: saved[0].body,
                author: saved[0].author,
            },
            {
                object_key: 'status:77',
                open_url: 'https://x.com/other/status/77',
                body: '作者乙的回复原话。',
                author: '作者乙 @other',
            }
        );
    });

    it('user keeping the toolbar on that page signs the parent author', async () => {
        const parent = xCard({
            statusId: '42',
            text: '父帖原话。',
            author: '纸屿 @zhiyu',
        });
        const reply = xCard({
            statusId: '77',
            handle: 'other',
            text: '作者乙的回复原话。',
            author: '作者乙 @other',
        });
        const nextPage = xPage({ url: 'https://x.com/zhiyu/status/42', cards: [parent, reply] });
        nextPage.selection = selectionInside({ anchor: reply, text: '作者乙的回复原话。' });

        const saved = await toolbarSave(nextPage);

        assert.equal(saved[0].author, '纸屿 @zhiyu');
        assert.equal(saved[0].body, '父帖原话。');
    });

    it('user selecting a paragraph inside an X article keeps the article', async () => {
        const paragraph = { closest: () => null };
        const nextPage = xPage({
            url: 'https://x.com/zhiyu/article/99',
            articleBody: '第一段。\n第二段继续。',
            articleAuthor: '纸屿 @zhiyu',
            articleNodes: [paragraph],
        });
        nextPage.selection = selectionInside({ anchor: paragraph, text: '第二段继续。' });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '第二段继续。',
        });

        assert.equal(saved.length, 1);
        assert.equal(saved[0].object_key, 'article:99');
        assert.equal(saved[0].body, '第二段继续。');
        assert.equal(saved[0].author, '纸屿 @zhiyu');
    });

    it('user selecting a reply shown on an article page is refused', async () => {
        const reply = xCard({
            statusId: '77',
            text: '文章页里的一条回复。',
            author: '作者乙 @other',
        });
        const nextPage = xPage({
            url: 'https://x.com/zhiyu/article/99',
            articleBody: '文章正文。',
            articleAuthor: '纸屿 @zhiyu',
            cards: [reply],
            rootCards: [reply],
            articleByline: { innerText: '纸屿 @zhiyu', closest: () => null },
        });
        nextPage.selection = selectionInside({ anchor: reply, text: '文章页里的一条回复。' });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '文章页里的一条回复。',
        });

        assert.equal(saved.length, 0);
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user selecting beside an article is refused instead of the page frame', async () => {
        const aside = { closest: () => null };
        const nextPage = xPage({
            url: 'https://x.com/zhiyu/article/99',
            articleBody: '文章正文。',
            mainText: '侧栏推荐的一段。',
        });
        nextPage.selection = selectionInside({ anchor: aside, text: '侧栏推荐的一段。' });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '侧栏推荐的一段。',
        });

        assert.equal(saved.length, 0);
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user saving an article whose read view holds a card gets no author', async () => {
        const card = xCard({ statusId: '77', handle: 'other', text: '读视图里嵌套的推荐帖。' });
        const nextPage = xPage({
            url: 'https://x.com/i/article/99',
            cards: [card],
            articleBody: '文章正文。',
            rootCards: [card],
            articleByline: card.querySelector('[data-testid="User-Name"]'),
        });

        const saved = await toolbarSave(nextPage);

        assert.equal(saved.length, 1);
        assert.equal(
            saved[0].author,
            null,
            'a card byline nested in the read view is not the article'
        );
    });

    it('user with a byline only in the page frame gets no article author', async () => {
        const nextPage = xPage({
            url: 'https://x.com/i/article/99',
            articleBody: '文章正文。',
            pageByline: { innerText: '纸屿 @zhiyu', closest: () => null },
        });

        const saved = await toolbarSave(nextPage);

        assert.equal(saved.length, 1);
        assert.equal(
            saved[0].author,
            null,
            'the first name on the page is not proof of who wrote the article'
        );
    });

    it('user selecting from the article body into a nested card is refused', async () => {
        const card = xCard({ statusId: '77', text: '文章里嵌的一条回复。' });
        const paragraph = { closest: () => null };
        const nextPage = xPage({
            url: 'https://x.com/zhiyu/article/99',
            cards: [card],
            articleBody: '文章正文。\n文章里嵌的一条回复。',
            articleAuthor: '纸屿 @zhiyu',
            articleNodes: [paragraph],
            rootCards: [card],
        });
        nextPage.selection = selectionInside({
            anchor: paragraph,
            focus: card,
            text: '文章正文。\n文章里嵌的一条回复。',
        });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '文章正文。\n文章里嵌的一条回复。',
        });

        assert.equal(saved.length, 0, 'a range ending inside another post is not the article');
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user selecting from a nested card back into the article body is refused', async () => {
        const card = xCard({ statusId: '77', text: '文章里嵌的一条回复。' });
        const paragraph = { closest: () => null };
        const nextPage = xPage({
            url: 'https://x.com/zhiyu/article/99',
            cards: [card],
            articleBody: '文章正文。\n文章里嵌的一条回复。',
            articleAuthor: '纸屿 @zhiyu',
            articleNodes: [paragraph],
            rootCards: [card],
        });
        nextPage.selection = selectionInside({
            anchor: card,
            focus: paragraph,
            text: '文章正文。\n文章里嵌的一条回复。',
        });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '文章正文。\n文章里嵌的一条回复。',
        });

        assert.equal(saved.length, 0);
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user whose menu text no longer matches the page is refused', async () => {
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });
        const reply = linuxDoPost({ number: 15, text: '页面上现在的选段。', author: '折页' });
        const nextPage = linuxDoPage({ posts: [topic, reply] });
        nextPage.selection = selectionInside({ anchor: reply, text: '页面上现在的选段。' });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '菜单里带着的旧选段。',
        });

        assert.equal(saved.length, 0);
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user whose menu copy is a cut prefix of the live selection is refused', async () => {
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });
        const reply = linuxDoPost({ number: 15, text: '楼'.repeat(3_000), author: '折页' });
        const nextPage = linuxDoPage({ posts: [topic, reply] });
        nextPage.selection = selectionInside({ anchor: reply, text: '楼'.repeat(3_000) });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '楼'.repeat(2_000),
        });

        assert.equal(saved.length, 0);
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user whose selection is longer than the bound is refused, not cut', async () => {
        const long = '楼'.repeat(20_001);
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });
        const reply = linuxDoPost({ number: 15, text: long, author: '折页' });
        const nextPage = linuxDoPage({ posts: [topic, reply] });
        nextPage.selection = selectionInside({ anchor: reply, text: long });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: long,
        });

        assert.equal(saved.length, 0, 'a passage over the bound is never saved as a full quote');
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user whose menu copy only shares the bound prefix is refused', async () => {
        const onPage = '楼'.repeat(20_000) + '新';
        const inMenu = '楼'.repeat(20_000) + '旧';
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });
        const reply = linuxDoPost({ number: 15, text: onPage, author: '折页' });
        const nextPage = linuxDoPage({ posts: [topic, reply] });
        nextPage.selection = selectionInside({ anchor: reply, text: onPage });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: inMenu,
        });

        assert.equal(saved.length, 0, 'two cut copies of the same prefix prove nothing');
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user selecting exactly the bound keeps the whole passage', async () => {
        const text = '楼'.repeat(20_000);
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });
        const reply = linuxDoPost({ number: 15, text, author: '折页' });
        const nextPage = linuxDoPage({ posts: [topic, reply] });
        nextPage.selection = selectionInside({ anchor: reply, text });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: text,
        });

        assert.equal(saved.length, 1);
        assert.equal(saved[0].body.length, 20_000);
        assert.equal(saved[0].coverage, 'excerpt');
    });

    it('user whose menu text and page selection are both empty is refused', async () => {
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });
        const nextPage = linuxDoPage({ posts: [topic] });
        nextPage.selection = null;

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '',
        });

        assert.equal(saved.length, 0, 'a selection entry may not fall back to the parent object');
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user whose selection vanished is refused instead of the parent object', async () => {
        const topic = linuxDoPost({ number: 1, text: '首帖正文', author: '楼主' });
        const nextPage = linuxDoPage({ posts: [topic] });
        nextPage.selection = null;

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '刚才复制走的那段。',
        });

        assert.equal(saved.length, 0);
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user opening a reply link the page never rendered still saves the topic', async () => {
        const other = v2exReply({ number: 12, text: '另一条回复。', author: '别人' });
        const nextPage = v2exPage({
            url: 'https://www.v2ex.com/t/1234#r_58',
            replies: [other],
        });

        const saved = await toolbarSave(nextPage);

        assert.equal(saved.length, 1);
        assert.equal(saved[0].target_key, 'topic/whole');
        assert.equal(saved[0].body, '主楼正文');
        assert.equal(
            saved[0].open_url.includes('#r_'),
            false,
            'a hash the page never showed may not steer the toolbar'
        );
    });

    it('user selecting a reply that is no longer on the page is refused', async () => {
        const other = v2exReply({ number: 12, text: '另一条回复。', author: '别人' });
        const nextPage = v2exPage({
            url: 'https://www.v2ex.com/t/1234#r_58',
            replies: [other],
            body: '主楼正文里并没有那段话。',
        });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '页面已经不存在的回复选段。',
        });

        assert.equal(saved.length, 0, 'a named sub-object that vanished is never guessed');
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user selecting a topic paragraph keeps it as a topic excerpt', async () => {
        const paragraph = { closest: () => null };
        const nextPage = v2exPage({
            body: '主题正文第一段。',
            topicNodes: [paragraph],
        });
        nextPage.selection = selectionInside({ anchor: paragraph, text: '主题正文第一段。' });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '主题正文第一段。',
        });

        assert.equal(saved.length, 1);
        assert.equal(saved[0].object_key, 'topic:1234');
        assert.match(saved[0].target_key, /^excerpt:[0-9a-f]{8}\/whole$/u);
        assert.equal(saved[0].open_url, 'https://www.v2ex.com/t/1234');
        assert.equal(saved[0].open_precision, 'parent');
    });

    it('user clicking the toolbar keeps the whole video across a time link', async () => {
        const saved = await toolbarSave(
            youTubePage({
                url: 'https://www.youtube.com/watch?v=abc123def4&t=90',
                currentTime: 300,
            })
        );

        assert.equal(saved.length, 1);
        assert.equal(saved[0].target_key, 'video/whole');
        assert.equal(saved[0].open_url, 'https://www.youtube.com/watch?v=abc123def4');
    });

    it('user at the very first second still gets that moment', async () => {
        const saved = await menuSave(
            youTubePage({
                url: 'https://www.youtube.com/watch?v=abc123def4&t=90',
                currentTime: 0,
            }),
            { menuItemId: 'touchai-save-time' }
        );

        assert.equal(saved.length, 1);
        assert.equal(saved[0].target_key, 'time:0/whole');
        assert.equal(saved[0].selector_value, '0');
        assert.match(saved[0].title, /^0:00 · /u);
        assert.equal(
            saved[0].open_url,
            'https://www.youtube.com/watch?v=abc123def4&t=0s',
            'a note about the first second is not the same pointer as the whole video'
        );
    });

    it('user saving the whole video never gets a time in the link', async () => {
        const saved = await toolbarSave(
            youTubePage({ url: 'https://www.youtube.com/watch?v=abc123def4', currentTime: 0 })
        );

        assert.equal(saved.length, 1);
        assert.equal(saved[0].open_url, 'https://www.youtube.com/watch?v=abc123def4');
    });

    for (const caseName of ['no player', 'player without a video']) {
        it(`user with ${caseName} but another video on the page is refused a moment`, async () => {
            const nextPage = youTubePage({
                url: 'https://www.youtube.com/watch?v=abc123def4&t=90',
                currentTime: 120,
                hasPlayer: caseName === 'player without a video',
                playerHasVideo: caseName !== 'player without a video',
                hasPageVideo: true,
            });
            assert.equal(nextPage.playerVideo, null, 'the located player holds no media');
            assert.equal(nextPage.pageVideo.currentTime, 120, 'another video is still clocked');

            const saved = await menuSave(nextPage, { menuItemId: 'touchai-save-time' });

            assert.equal(
                saved.length,
                0,
                "someone else's media is not the addressed video's clock"
            );
            assert.match(titles.at(-1), /不能这样保存/u);
        });

        it(`user with ${caseName} still saves the whole video from the toolbar`, async () => {
            for (const hasDescription of [true, false]) {
                const nextPage = youTubePage({
                    url: 'https://www.youtube.com/watch?v=abc123def4&t=90',
                    currentTime: 120,
                    hasPlayer: caseName === 'player without a video',
                    playerHasVideo: caseName !== 'player without a video',
                    hasPageVideo: true,
                    hasDescription,
                });

                const saved = await toolbarSave(nextPage);

                assert.equal(saved.length, 1, `for description ${String(hasDescription)}`);
                assert.equal(saved[0].target_key, 'video/whole');
                assert.equal(saved[0].body, hasDescription ? '时长 04:00。' : null);
                assert.equal(saved[0].coverage, hasDescription ? 'full' : 'pointer');
                assert.equal(saved[0].open_url, 'https://www.youtube.com/watch?v=abc123def4');
            }
        });
    }

    it('user choosing the selection menu on a running video is refused', async () => {
        const nextPage = youTubePage({
            url: 'https://www.youtube.com/watch?v=abc123def45',
            currentTime: 90,
        });
        nextPage.selection = selectionInside({ anchor: null, text: '评论区的一句话' });

        const saved = await menuSave(nextPage, {
            menuItemId: 'touchai-save-selection',
            selectionText: '评论区的一句话',
        });

        assert.equal(saved.length, 0, 'a comment selection is never a saved passage here');
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user whose player reports no usable position is refused instead of zero', async () => {
        for (const unusable of ['missing', Number.NaN, -1]) {
            const nextPage = youTubePage({
                url: 'https://www.youtube.com/watch?v=abc123def4&t=90',
                currentTime: 120,
            });
            if (unusable === 'missing') delete nextPage.playerVideo.currentTime;
            else nextPage.playerVideo.currentTime = unusable;

            const saved = await menuSave(nextPage, { menuItemId: 'touchai-save-time' });

            assert.equal(saved.length, 0, `for ${String(unusable)}`);
            assert.match(titles.at(-1), /不能这样保存/u, `for ${String(unusable)}`);
        }
    });

    it('user on a live stream is refused a moment', async () => {
        const saved = await menuSave(
            youTubePage({
                url: 'https://www.youtube.com/watch?v=abc123def4',
                currentTime: 30,
                live: true,
            }),
            { menuItemId: 'touchai-save-time' }
        );

        assert.equal(saved.length, 0);
        assert.match(titles.at(-1), /不能这样保存/u);
    });

    it('user on a live stream still saves the whole video from the toolbar', async () => {
        const saved = await toolbarSave(
            youTubePage({
                url: 'https://www.youtube.com/watch?v=abc123def4',
                currentTime: 30,
                live: true,
            })
        );

        assert.equal(saved.length, 1);
        assert.equal(saved[0].target_key, 'video/whole');
    });

    it('user during an ad is refused a moment instead of the link time', async () => {
        const saved = await menuSave(
            youTubePage({
                url: 'https://www.youtube.com/watch?v=abc123def4&t=90',
                currentTime: 90,
                adShowing: true,
            }),
            { menuItemId: 'touchai-save-time' }
        );

        assert.equal(saved.length, 0);
        assert.match(titles.at(-1), /不能这样保存/u);
    });
});
