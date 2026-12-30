import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CONFIG_KEY } from '../src/config.js';
import { createWorld, node } from './reply-harness.js';

const TOPIC_URL = 'https://www.v2ex.com/t/1234';
const MESSAGE = 'touchai-site-bookmark-confirmed';

function topicPage({ saved = false, topicId = '1234' } = {}) {
    const path = '/' + (saved ? 'unfavorite' : 'favorite') + '/topic/' + topicId + '?once=1';
    const href = 'https://www.v2ex.com' + path;
    const bookmark = node({
        tag: 'a',
        href,
        attrs: { href },
        text: saved ? '取消收藏' : '加入收藏',
    });
    const root = node({
        tag: 'main',
        children: [
            node({ tag: 'h1', text: '测试主题' }),
            node({ tag: 'div', cls: ['topic_content'], text: '这是主题正文。' }),
            bookmark,
        ],
    });
    return { root, bookmark };
}

async function setup(options = {}) {
    const world = createWorld();
    world.grant('v2ex');
    world.store(CONFIG_KEY, { enabled: true, excludedSites: [] });
    const page = topicPage(options);
    const { doc } = world.openTab({ url: TOPIC_URL, root: page.root, title: '测试主题 - V2EX' });
    world.answer((request) =>
        request.method === 'status'
            ? { v: 1, id: request.id, ok: true }
            : { v: 1, id: request.id, ok: true, itemId: 'saved-item', alreadySaved: false }
    );
    await world.boot();
    await world.quiesce();
    return { world, doc, page };
}

function captures(world) {
    return world.sends.filter((request) => request.method === 'capture');
}

async function settlePage(world) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await world.quiesce();
}

describe('given a signed-in V2EX topic', () => {
    it('user gets one capture when a trusted click changes the topic to unfavorite', async () => {
        const { world, doc, page } = await setup();

        await world.clickIn(doc, page.bookmark);
        const confirmed = 'https://www.v2ex.com/unfavorite/topic/1234?once=2';
        page.bookmark.href = confirmed;
        page.bookmark.setAttribute('href', confirmed);
        await settlePage(world);

        const messages = world.messages.filter(({ message }) => message.type === MESSAGE);
        assert.equal(messages.length, 1);
        assert.equal(messages[0].message.site, 'v2ex.com');
        assert.equal(messages[0].message.objectId, '1234');
        assert.equal(captures(world).length, 1);
        assert.equal(captures(world)[0].payload.object_key, 'topic:1234');
        assert.equal(captures(world)[0].payload.target_key, 'topic/whole');
    });

    it('user gets one capture after a trusted click survives the full-page redirect', async () => {
        const { world, doc, page } = await setup();

        await world.clickIn(doc, page.bookmark);
        const nextPage = topicPage({ saved: true });
        const nextDoc = world.navigateIn(doc, {
            url: TOPIC_URL,
            root: nextPage.root,
            title: '测试主题 - V2EX',
        });
        await settlePage(world);

        assert.equal(nextDoc.alive, true);
        assert.equal(
            world.messages.filter(({ message }) => message.type === MESSAGE).length,
            1
        );
        assert.equal(captures(world).length, 1);
        assert.equal(captures(world)[0].payload.object_key, 'topic:1234');
    });

    it('user gets no capture when the topic is already unfavorited', async () => {
        const { world, doc, page } = await setup({ saved: true });

        await world.clickIn(doc, page.bookmark);
        await world.quiesce();

        assert.deepEqual(world.messages, []);
        assert.equal(captures(world).length, 0);
    });

    it('user gets no capture from an untrusted or mismatched favorite click', async () => {
        const untrusted = await setup();
        await untrusted.world.clickIn(untrusted.doc, untrusted.page.bookmark, { trusted: false });
        const untrustedHref = 'https://www.v2ex.com/unfavorite/topic/1234?once=2';
        untrusted.page.bookmark.href = untrustedHref;
        untrusted.page.bookmark.setAttribute('href', untrustedHref);
        await untrusted.world.quiesce();
        assert.deepEqual(untrusted.world.messages, []);
        assert.equal(captures(untrusted.world).length, 0);

        const mismatched = await setup();
        const mismatchedHref = 'https://www.v2ex.com/favorite/topic/9999?once=1';
        mismatched.page.bookmark.href = mismatchedHref;
        mismatched.page.bookmark.setAttribute('href', mismatchedHref);
        await mismatched.world.clickIn(mismatched.doc, mismatched.page.bookmark);
        await mismatched.world.quiesce();
        assert.deepEqual(mismatched.world.messages, []);
        assert.equal(captures(mismatched.world).length, 0);
    });
});
