import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CONFIG_KEY } from '../src/config.js';
import { createWorld, node } from './reply-harness.js';

const URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';

function youtubeWatchPage({ selected = false, menuLabel = null, menuTag = 'button' } = {}) {
    const save = node({
        tag: 'button',
        attrs: { 'aria-label': 'Save to playlist' },
        text: 'Save to playlist',
    });
    const watchLater = node({
        tag: menuTag,
        attrs: {
            role: menuTag === 'tp-yt-paper-item' ? 'option' : 'menuitemcheckbox',
            'aria-label':
                menuLabel ?? `Watch later, Private, ${selected ? 'Selected' : 'Not selected'}`,
            ...(menuLabel ? {} : { 'aria-checked': selected ? 'true' : 'false' }),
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
    world.answer((request) =>
        request.method === 'status'
            ? { v: 1, id: request.id, ok: true }
            : { v: 1, id: request.id, ok: true, itemId: 'saved-item', alreadySaved: false }
    );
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
        assert.equal(
            world.sends.filter((request) => request.method === 'capture').length,
            1,
            'the verified site gate accepts the confirmed flow'
        );
    });

    it('user gets one confirmation after YouTube replaces the selected menu item', async () => {
        const { world, doc, page } = await setup();
        await world.clickIn(doc, page.save);
        await world.clickIn(doc, page.watchLater);

        const replacement = node({
            tag: 'button',
            attrs: {
                role: 'menuitemcheckbox',
                'aria-label': 'Watch later, Private, Selected',
                'aria-checked': 'true',
            },
            text: 'Watch later',
        });
        page.watchLater.replaceWith(replacement);
        replacement.setAttribute('aria-label', 'Watch later, Private, Selected');
        await world.quiesce();

        const confirmed = world.messages.map(({ message }) => message);
        assert.equal(confirmed.length, 1);
        assert.equal(confirmed[0].objectId, 'jNQXAC9IVRw');
        assert.equal(
            world.sends.filter((request) => request.method === 'capture').length,
            1,
            'the replacement control still completes the verified flow'
        );
    });

    it('user gets one confirmation when Watch Later uses YouTube action labels', async () => {
        const { world, doc, page } = await setup({
            menuLabel: 'Save to Watch later',
            menuTag: 'tp-yt-paper-item',
        });
        await world.clickIn(doc, page.save);
        await world.clickIn(doc, page.watchLater);
        page.watchLater.setAttribute('aria-label', 'Remove from Watch later');
        await world.quiesce();

        const confirmed = world.messages.map(({ message }) => message);
        assert.equal(confirmed.length, 1);
        assert.equal(confirmed[0].objectId, 'jNQXAC9IVRw');
        assert.equal(
            world.sends.filter((request) => request.method === 'capture').length,
            1,
            'the action-label flow completes the verified save'
        );
    });

    it('user gets one confirmation from a trusted shadow-dom pointer path after the menu closes', async () => {
        const { world, doc, page } = await setup();
        const shadowTarget = node({ tag: 'div' });
        await world.clickIn(doc, page.save, { type: 'pointerup' });
        await world.clickIn(doc, shadowTarget, {
            type: 'pointerup',
            path: [shadowTarget, page.watchLater],
        });
        page.watchLater.setAttribute('aria-checked', 'true');
        page.watchLater.setAttribute('aria-label', 'Watch later, Private, Selected');
        page.watchLater.detach();
        await world.quiesce();

        const confirmed = world.messages.map(({ message }) => message);
        assert.equal(confirmed.length, 1);
        assert.equal(confirmed[0].type, 'touchai-site-bookmark-confirmed');
        assert.equal(confirmed[0].objectId, 'jNQXAC9IVRw');
        assert.equal(
            world.sends.filter((request) => request.method === 'capture').length,
            1,
            'the trusted shadow-dom path completes the verified flow'
        );
    });

    it('user gets one confirmation when the closed menu later reopens with Watch Later selected', async () => {
        const { world, doc, page } = await setup();
        page.save.click = () => {
            page.root.append(
                node({
                    tag: 'button',
                    attrs: {
                        role: 'menuitemcheckbox',
                        'aria-label': 'Watch later, Private, Selected',
                        'aria-checked': 'true',
                    },
                    text: 'Watch later',
                })
            );
        };

        await world.clickIn(doc, page.save);
        await world.clickIn(doc, page.watchLater);
        page.watchLater.detach();
        await new Promise((resolve) => setTimeout(resolve, 350));

        const confirmed = world.messages.map(({ message }) => message);
        assert.equal(confirmed.length, 1);
        assert.equal(confirmed[0].objectId, 'jNQXAC9IVRw');
        assert.equal(
            world.sends.filter((request) => request.method === 'capture').length,
            1,
            'the confirmed Watch Later state completes the save once'
        );
    });

    it('user gets one confirmation after the save control returns during menu verification', async () => {
        const { world, doc, page } = await setup();

        await world.clickIn(doc, page.save);
        await world.clickIn(doc, page.watchLater);
        page.watchLater.setAttribute('aria-checked', 'true');
        page.watchLater.setAttribute('aria-label', 'Watch later, Private, Selected');
        page.watchLater.detach();
        page.save.detach();

        await new Promise((resolve) => setTimeout(resolve, 180));
        page.root.append(page.save);
        await new Promise((resolve) => setTimeout(resolve, 180));

        const confirmed = world.messages.map(({ message }) => message);
        assert.equal(confirmed.length, 1);
        assert.equal(confirmed[0].objectId, 'jNQXAC9IVRw');
        assert.equal(
            world.sends.filter((request) => request.method === 'capture').length,
            1,
            'the recovered save control lets verification finish once'
        );
    });

    it('user gets one confirmation when the closed shadow menu item reports selected later', async () => {
        const { world, doc, page } = await setup();
        const shadowItem = node({
            tag: 'button',
            attrs: {
                role: 'menuitemcheckbox',
                'aria-label': 'Watch later, Private, Not selected',
                'aria-checked': 'false',
            },
            text: 'Watch later',
        });
        const shadowRoot = node({ tag: 'div', children: [shadowItem] });
        shadowRoot.ownerDocument = doc.document;
        shadowItem.ownerDocument = doc.document;

        await world.clickIn(doc, page.save);
        await world.clickIn(doc, shadowItem, { type: 'pointerup' });
        shadowItem.detach();
        await new Promise((resolve) => setTimeout(resolve, 400));
        shadowItem.setAttribute('aria-checked', 'true');
        shadowItem.setAttribute('aria-label', 'Watch later, Private, Selected');
        await new Promise((resolve) => setTimeout(resolve, 50));

        const confirmed = world.messages.map(({ message }) => message);
        assert.equal(confirmed.length, 1);
        assert.equal(confirmed[0].type, 'touchai-site-bookmark-confirmed');
        assert.equal(confirmed[0].objectId, 'jNQXAC9IVRw');
        assert.equal(
            world.sends.filter((request) => request.method === 'capture').length,
            1,
            'the delayed shadow-item state completes the save once'
        );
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
