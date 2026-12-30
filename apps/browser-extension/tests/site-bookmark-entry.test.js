import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CONFIG_KEY } from '../src/config.js';
import { createWorld, node } from './reply-harness.js';

const MESSAGE = 'touchai-site-bookmark-confirmed';
const URL = 'https://x.com/hiqiancheng/status/42';
const YOUTUBE_URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';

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

async function setupYouTube({
    menuOpen = true,
    marker = null,
    menuLabel = 'Watch later, Private, Selected',
    menuTag = 'button',
} = {}) {
    const world = createWorld();
    world.grant('youtube');
    world.store(CONFIG_KEY, { enabled: true, excludedSites: [] });
    const root = node({
        tag: 'main',
        children: [
            node({
                tag: 'ytd-watch-metadata',
                children: [node({ tag: 'h1', text: 'Me at the zoo' })],
            }),
            ...(menuOpen
                ? [
                      node({
                          tag: menuTag,
                          attrs: {
                              role: menuTag === 'tp-yt-paper-item' ? 'option' : 'menuitemcheckbox',
                              'aria-label': menuLabel,
                              ...(menuLabel === 'Watch later, Private, Selected'
                                  ? { 'aria-checked': 'true' }
                                  : {}),
                          },
                          text: 'Watch later',
                      }),
                  ]
                : []),
        ],
    });
    const { doc } = world.openTab({
        url: YOUTUBE_URL,
        root,
        title: 'Me at the zoo - YouTube',
    });
    if (marker) {
        doc.window.sessionStorage.setItem(
            'touchai:youtube:watch-later-confirmed',
            JSON.stringify(marker)
        );
    }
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
    it('user gets one saved status after X confirms the native bookmark', async () => {
        const { world, doc } = await setup();
        world.deliver(bookmarkMessage(), sender(doc));
        world.deliver(bookmarkMessage(), sender(doc));
        await world.quiesce();

        const captures = world.sends.filter((request) => request.method === 'capture');
        assert.equal(captures.length, 1);
        assert.equal(captures[0].payload.site_instance, 'x.com');
        assert.equal(captures[0].payload.object_key, 'status:42');
        assert.equal(captures[0].payload.target_key, 'post/whole');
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

describe('given a user saves a YouTube video to Watch Later', () => {
    it('user gets one automatic capture after YouTube confirms Watch Later', async () => {
        const { world, doc } = await setupYouTube();
        world.deliver(
            {
                type: MESSAGE,
                site: 'youtube.com',
                objectId: 'jNQXAC9IVRw',
                url: YOUTUBE_URL,
                candidateId: 'youtube-candidate-1',
            },
            sender(doc)
        );
        await world.quiesce();

        const captures = world.sends.filter((request) => request.method === 'capture');
        assert.equal(captures.length, 1);
        assert.equal(captures[0].payload.object_key, 'video:jNQXAC9IVRw');
        assert.equal(world.titles.length, 1);
    });

    it('user gets one automatic capture after the Watch Later menu closes', async () => {
        const candidateId = 'youtube-closed-menu-1';
        const { world, doc } = await setupYouTube({
            menuOpen: false,
            marker: {
                videoId: 'jNQXAC9IVRw',
                url: YOUTUBE_URL,
                candidateId,
                confirmedAt: Date.now(),
            },
        });
        world.deliver(
            {
                type: MESSAGE,
                site: 'youtube.com',
                objectId: 'jNQXAC9IVRw',
                url: YOUTUBE_URL,
                candidateId,
            },
            sender(doc)
        );
        await world.quiesce();

        const captures = world.sends.filter((request) => request.method === 'capture');
        assert.equal(captures.length, 1);
        assert.equal(captures[0].payload.object_key, 'video:jNQXAC9IVRw');
    });

    it('user gets one automatic capture after YouTube reports Remove from Watch later', async () => {
        const { world, doc } = await setupYouTube({
            menuLabel: 'Remove from Watch later',
            menuTag: 'tp-yt-paper-item',
        });
        world.deliver(
            {
                type: MESSAGE,
                site: 'youtube.com',
                objectId: 'jNQXAC9IVRw',
                url: YOUTUBE_URL,
                candidateId: 'youtube-action-label-1',
            },
            sender(doc)
        );
        await world.quiesce();

        const captures = world.sends.filter((request) => request.method === 'capture');
        assert.equal(captures.length, 1);
        assert.equal(captures[0].payload.object_key, 'video:jNQXAC9IVRw');
    });
});
