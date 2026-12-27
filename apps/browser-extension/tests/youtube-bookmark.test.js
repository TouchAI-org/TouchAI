import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CONFIG_KEY } from '../src/config.js';
import { createWorld, node } from './reply-harness.js';

const URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';

function youtubeWatchPage({ selected = false } = {}) {
    const save = node({
        tag: 'button',
        attrs: { 'aria-label': 'Save to playlist' },
        text: 'Save to playlist',
    });
    const watchLater = node({
        tag: 'button',
        attrs: {
            role: 'menuitemcheckbox',
            'aria-label': `Watch later, Private, ${selected ? 'Selected' : 'Not selected'}`,
            'aria-checked': selected ? 'true' : 'false',
        },
        text: 'Watch later',
    });
    const root = node({
        tag: 'main',
        children: [save, watchLater],
    });
    return { root, save, watchLater };
}

async function setup({ selected = false } = {}) {
    const world = createWorld();
    world.grant('youtube');
    world.store(CONFIG_KEY, { enabled: true, excludedSites: [] });
    const page = youtubeWatchPage({ selected });
    const { doc } = world.openTab({ url: URL, root: page.root, title: 'Me at the zoo - YouTube' });
    await world.boot();
    await world.quiesce();
    return { world, doc, page };
}

describe('given a signed-in YouTube video with Watch Later unselected', () => {
    it('user gets one confirmation after selecting Watch Later for the same video', async () => {
        const { world, doc, page } = await setup();
        await world.clickIn(doc, page.save);
        await world.clickIn(doc, page.watchLater);
        page.watchLater.setAttribute('aria-checked', 'true');
        page.watchLater.setAttribute('aria-label', 'Watch later, Private, Selected');
        await world.quiesce();

        const confirmed = world.messages.map(({ message }) => message);
        assert.equal(confirmed.length, 1);
        assert.equal(confirmed[0].type, 'touchai-site-bookmark-confirmed');
        assert.equal(confirmed[0].site, 'youtube.com');
        assert.equal(confirmed[0].objectId, 'jNQXAC9IVRw');
        assert.equal(confirmed[0].url, URL);
        assert.equal(world.sends.length, 0, 'the unverified site gate stays closed');
    });

    it('user gets no confirmation when Watch Later was already selected', async () => {
        const { world, doc, page } = await setup({ selected: true });
        await world.clickIn(doc, page.save);
        await world.clickIn(doc, page.watchLater);
        await world.quiesce();

        assert.deepEqual(world.messages, []);
        assert.deepEqual(world.sends, []);
    });

    it('user gets no confirmation when a script clicks Watch Later', async () => {
        const { world, doc, page } = await setup();
        await world.clickIn(doc, page.save, { trusted: false });
        await world.clickIn(doc, page.watchLater, { trusted: false });
        page.watchLater.setAttribute('aria-checked', 'true');
        page.watchLater.setAttribute('aria-label', 'Watch later, Private, Selected');
        await world.quiesce();

        assert.deepEqual(world.messages, []);
        assert.deepEqual(world.sends, []);
    });

    it('user gets no confirmation when the menu closes before the same video shows selected', async () => {
        const { world, doc, page } = await setup();
        await world.clickIn(doc, page.save);
        await world.clickIn(doc, page.watchLater);
        page.watchLater.detach();
        await world.quiesce();

        assert.deepEqual(world.messages, []);
    });
});
