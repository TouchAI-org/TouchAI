import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CONFIG_KEY } from '../src/config.js';
import { createWorld, node } from './reply-harness.js';

const MESSAGE = 'touchai-site-bookmark-confirmed';
const URL = 'https://x.com/hiqiancheng/status/42';

function xStatusPage({ saved = true } = {}) {
    return node({
        tag: 'main',
        children: [
            node({ tag: 'h1', text: '状态 42' }),
            node({
                tag: 'li',
                children: [
                    node({
                        tag: 'article',
                        children: [
                            node({
                                tag: 'a',
                                href: URL,
                                attrs: { href: URL },
                            }),
                            node({
                                tag: 'div',
                                attrs: { lang: 'zh-CN', dir: 'auto' },
                                text: '这条帖子由用户刚刚收藏。',
                            }),
                            node({
                                tag: 'button',
                                attrs: {
                                    'aria-label': saved ? '已加入书签' : '书签',
                                    'aria-pressed': saved ? 'true' : 'false',
                                },
                            }),
                        ],
                    }),
                ],
            }),
        ],
    });
}

function bookmarkMessage(overrides = {}) {
    return {
        type: MESSAGE,
        site: 'x.com',
        objectId: '42',
        url: URL,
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

async function setup({ enabled = true, saved = true } = {}) {
    const world = createWorld();
    world.grant('x');
    if (enabled) world.store(CONFIG_KEY, { enabled: true, excludedSites: [] });
    const { doc } = world.openTab({ url: URL, root: xStatusPage({ saved }), title: '状态 42 / X' });
    world.answer((request) =>
        request.method === 'status'
            ? { v: 1, id: request.id, ok: true }
            : { v: 1, id: request.id, ok: true, itemId: 'saved-item', alreadySaved: false }
    );
    await world.boot();
    await world.quiesce();
    return { world, doc };
}

describe('given a user bookmarks an X status on its own page', () => {
    it('user gets no saved status while X native favorite verification is pending', async () => {
        const { world, doc } = await setup();
        world.deliver(bookmarkMessage(), sender(doc));
        world.deliver(bookmarkMessage(), sender(doc));
        await world.quiesce();

        assert.deepEqual(world.sends, []);
        assert.deepEqual(world.titles, []);
    });

    it('user gets no saved status when automatic collection is disabled', async () => {
        const { world, doc } = await setup({ enabled: false });
        world.deliver(bookmarkMessage(), sender(doc));
        await world.quiesce();

        assert.deepEqual(world.sends, []);
    });

    it('user gets no saved status when the bookmark is no longer confirmed', async () => {
        const { world, doc } = await setup({ saved: false });
        world.deliver(bookmarkMessage(), sender(doc));
        await world.quiesce();

        assert.equal(world.sends.filter((request) => request.method === 'capture').length, 0);
    });

    it('user gets no saved status from another frame', async () => {
        const { world, doc } = await setup();
        world.deliver(bookmarkMessage(), sender(doc, { frameId: 1 }));
        await world.quiesce();

        assert.deepEqual(world.sends, []);
    });
});
