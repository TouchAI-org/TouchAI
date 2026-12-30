// Copyright (c) 2026. 千诚. Licensed under GPL v3

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { CONFIG_KEY } from '../src/config.js';
import { createWorld, node } from './reply-harness.js';

beforeEach((context) => context.mock.timers.enable({ apis: ['setTimeout'] }));

const FAVORITE_MESSAGE = 'touchai-linuxdo-bookmark-confirmed';

function linuxDoPage(postId = '15') {
    const topic = node({
        tag: 'article',
        id: 'post_1',
        children: [
            node({ tag: 'a', cls: ['username'], text: 'topic-author' }),
            node({ tag: 'div', cls: ['cooked'], text: '首帖正文。' }),
        ],
    });
    const reply = node({
        tag: 'article',
        id: `post_${postId}`,
        children: [
            node({ tag: 'a', cls: ['username'], text: 'reply-author' }),
            node({ tag: 'div', cls: ['cooked'], text: '这条回复由用户刚刚收藏。' }),
            node({
                tag: 'button',
                cls: ['bookmark', 'bookmark-menu-trigger'],
                attrs: { 'aria-label': '将此帖子添加为书签', 'aria-pressed': 'false' },
            }),
        ],
    });
    const root = node({
        tag: 'main',
        children: [
            node({
                tag: 'div',
                id: 'topic-title',
                children: [node({ tag: 'h1', text: '测试主题' })],
            }),
            topic,
            reply,
        ],
    });
    return { root, reply, bookmark: reply.querySelector('.bookmark') };
}

async function setup({ enabled }) {
    const world = createWorld();
    world.grant('linuxdo');
    if (enabled) world.store(CONFIG_KEY, { enabled: true, excludedSites: [] });
    await world.boot();
    const page = linuxDoPage();
    const { doc } = world.openTab({
        url: 'https://linux.do/t/topic/1234',
        root: page.root,
        title: '测试主题 - LINUX DO',
    });
    world.answer((request) =>
        request.method === 'status'
            ? { v: 1, id: request.id, ok: true }
            : { v: 1, id: request.id, ok: true, itemId: 'saved-item', alreadySaved: false }
    );
    return { world, doc, reply: page.reply };
}

function favoriteMessage(overrides = {}) {
    return {
        type: FAVORITE_MESSAGE,
        url: 'https://linux.do/t/topic/1234',
        postNumber: '15',
        candidateId: 'candidate-1',
        ...overrides,
    };
}

function sender(doc, overrides = {}) {
    return {
        id: 'touchai-fixture',
        url: doc.url,
        documentId: doc.documentId,
        frameId: 0,
        tab: { id: doc.tabId },
        ...overrides,
    };
}

describe('given the user, the site, and TouchAI have completed the save setup', () => {
    it('user keeps collection disabled and no reply body is read or sent', async () => {
        const { world, doc } = await setup({ enabled: false });
        world.deliver(favoriteMessage(), sender(doc));
        await world.quiesce();

        assert.deepEqual(world.sends, []);
        assert.deepEqual(world.bodyReads(), []);
    });

    it('user gets one saved reply after LINUX DO confirms adding its bookmark', async () => {
        const { world, doc } = await setup({ enabled: true });
        const message = favoriteMessage();
        world.deliver(message, sender(doc));
        world.deliver(message, sender(doc));
        await world.quiesce();

        const captures = world.sends.filter((request) => request.method === 'capture');
        assert.equal(captures.length, 1);
        assert.equal(captures[0].payload.object_key, 'topic:1234');
        assert.equal(captures[0].payload.target_key, 'post:15/whole');
        assert.equal(captures[0].payload.open_url, 'https://linux.do/t/1234/15');
        assert.deepEqual(
            world.apiCalls.filter((call) => call.api === 'executeScript').at(-1).options.args,
            ['favorite', null, '15']
        );
    });

    it('user gets no page read when TouchAI refuses the native connection', async () => {
        const { world, doc } = await setup({ enabled: true });
        world.answer((request) => ({ v: 1, id: request.id, ok: false }));
        world.deliver(favoriteMessage(), sender(doc));
        await world.quiesce();

        assert.equal(world.sends.length, 1);
        assert.equal(world.sends[0].method, 'status');
        assert.deepEqual(world.bodyReads(), []);
    });

    it('user sends a message from another frame and TouchAI ignores it', async () => {
        const { world, doc } = await setup({ enabled: true });
        world.deliver(favoriteMessage(), sender(doc, { frameId: 2 }));
        await world.quiesce();

        assert.deepEqual(world.sends, []);
        assert.deepEqual(world.bodyReads(), []);
    });
});

describe('given a granted LINUX DO page was open when the extension started', () => {
    it('user saves a reply after adding its site bookmark', async () => {
        const world = createWorld();
        const page = linuxDoPage();
        world.grant('linuxdo');
        world.store(CONFIG_KEY, { enabled: true, excludedSites: [] });
        world.answer((request) =>
            request.method === 'status'
                ? { v: 1, id: request.id, ok: true }
                : { v: 1, id: request.id, ok: true, itemId: 'saved-item', alreadySaved: false }
        );
        const { doc } = world.openTab({
            url: 'https://linux.do/t/topic/1234',
            root: page.root,
            title: '测试主题 - LINUX DO',
        });

        await world.boot();
        await world.quiesce();
        await world.clickIn(doc, page.bookmark);
        page.bookmark.classList.add('bookmarked');
        page.bookmark.setAttribute('aria-pressed', 'true');
        await world.tick(100);

        const captures = world.sends.filter((request) => request.method === 'capture');
        assert.equal(captures.length, 1);
        assert.equal(captures[0].payload.target_key, 'post:15/whole');
        assert.equal(captures[0].payload.open_url, 'https://linux.do/t/1234/15');
    });

    it('user saves a bookmarked post when the topic URL includes its post number', async () => {
        const world = createWorld();
        const page = linuxDoPage('4');
        const url = 'https://linux.do/t/topic/3412507/2';
        world.grant('linuxdo');
        world.store(CONFIG_KEY, { enabled: true, excludedSites: [] });
        world.answer((request) =>
            request.method === 'status'
                ? { v: 1, id: request.id, ok: true }
                : { v: 1, id: request.id, ok: true, itemId: 'saved-item', alreadySaved: false }
        );
        const { doc } = world.openTab({
            url,
            root: page.root,
            title: '实测主题 - LINUX DO',
        });

        await world.boot();
        await world.quiesce();
        await world.clickIn(doc, page.bookmark);
        page.bookmark.classList.add('bookmarked');
        page.bookmark.setAttribute('aria-pressed', 'true');
        await world.tick(100);

        const captures = world.sends.filter((request) => request.method === 'capture');
        assert.equal(captures.length, 1);
        assert.equal(captures[0].payload.object_key, 'topic:3412507');
        assert.equal(captures[0].payload.target_key, 'post:4/whole');
        assert.equal(captures[0].payload.open_url, 'https://linux.do/t/3412507/4');
    });
});
