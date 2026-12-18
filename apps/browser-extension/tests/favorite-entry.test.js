// Copyright (c) 2026. 千诚. Licensed under GPL v3

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CONFIG_KEY } from '../src/config.js';
import { createWorld, node } from './reply-harness.js';

const FAVORITE_MESSAGE = 'touchai-linuxdo-bookmark-confirmed';

function linuxDoPage() {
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
        id: 'post_15',
        children: [
            node({ tag: 'a', cls: ['username'], text: 'reply-author' }),
            node({ tag: 'div', cls: ['cooked'], text: '这条回复由用户刚刚收藏。' }),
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
    return { root, reply };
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

describe('given a LINUX DO bookmark is confirmed after the user clicks it', () => {
    it('user keeps collection disabled and no reply body is read or sent', async () => {
        const { world, doc } = await setup({ enabled: false });
        world.deliver(favoriteMessage(), sender(doc));
        await world.quiesce();

        assert.deepEqual(world.sends, []);
        assert.deepEqual(world.bodyReads(), []);
    });

    it('user favorites a reply before the site is verified and no reply body is read', async () => {
        const { world, doc } = await setup({ enabled: true });
        const message = favoriteMessage();
        world.deliver(message, sender(doc));
        world.deliver(message, sender(doc));
        await world.quiesce();

        assert.deepEqual(world.sends, []);
        assert.deepEqual(world.bodyReads(), []);
    });

    it('user opens an unverified site and TouchAI does not check the native host', async () => {
        const { world, doc } = await setup({ enabled: true });
        world.deliver(favoriteMessage(), sender(doc));
        await world.quiesce();

        assert.deepEqual(world.sends, []);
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
