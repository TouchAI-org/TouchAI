// Copyright (c) 2026. 千诚. Licensed under GPL v3

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { autoCaptureBlock, VERIFIED_AUTO_SITES } from '../src/auto-gate.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { createWorld, node, resetTextReads, textReads } from './reply-harness.js';

const ON = { enabled: true, excludedSites: [] };
const OK = { granted: true, paired: true };
const BACKGROUND = readFileSync(new URL('../background.js', import.meta.url), 'utf8');

/** A watcher may retire state and keep a listener, but it may not read or send. */
function watcherBodies(source) {
    return [
        ...source.matchAll(
            /chrome\.(?:tabs|permissions)\?\.on\w+\?\.addListener\([\s\S]*?\n\}\);/gu
        ),
    ].map((one) => one[0]);
}

describe('given a site has user-enabled collection, permission, and a native connection', () => {
    it('user turning automatic linkage off stops every page', () => {
        assert.equal(
            autoCaptureBlock({ config: DEFAULT_CONFIG, site: 'x.com', ...OK }),
            'disabled'
        );
    });

    it('user excluding a site stops that site even while it stays authorised', () => {
        assert.equal(
            autoCaptureBlock({
                config: { enabled: true, excludedSites: ['youtube.com'] },
                site: 'youtube.com',
                granted: true,
                paired: true,
            }),
            'excluded'
        );
    });

    it('user is stopped before a site the browser never granted', () => {
        assert.equal(
            autoCaptureBlock({ config: ON, site: 'v2ex.com', granted: false, paired: true }),
            'not-granted'
        );
    });

    it('user is stopped before a desktop app that is not paired', () => {
        assert.equal(
            autoCaptureBlock({ config: ON, site: 'v2ex.com', granted: true, paired: false }),
            'not-paired'
        );
    });

    it('user cannot be sent through a site outside the five known ones', () => {
        assert.equal(
            autoCaptureBlock({ config: ON, site: 'evil.example', granted: true, paired: true }),
            'unknown-site'
        );
    });

    it('user gets capture only for sites with a completed signed-in save flow', () => {
        assert.deepEqual([...VERIFIED_AUTO_SITES], ['linux.do', 'x.com', 'v2ex.com', 'youtube.com']);
        assert.equal(autoCaptureBlock({ config: ON, site: 'linux.do', ...OK }), null);
        assert.equal(autoCaptureBlock({ config: ON, site: 'x.com', ...OK }), null);
        assert.equal(autoCaptureBlock({ config: ON, site: 'v2ex.com', ...OK }), null);
        assert.equal(autoCaptureBlock({ config: ON, site: 'youtube.com', ...OK }), null);
        for (const site of ['nodeseek.com']) {
            assert.equal(autoCaptureBlock({ config: ON, site, ...OK }), 'unverified');
        }
    });

    it('user keeps tab and permission watchers from initiating a save', () => {
        assert.ok(!/setInterval|runAutomatic/.test(BACKGROUND), 'an automatic sender');
        const watchers = watcherBodies(BACKGROUND);
        assert.ok(watchers.length > 0, 'the browser watchers are the only page listeners');
        for (const body of watchers) {
            // A watcher may not name a save; whether a helper reaches a page is proven below.
            assert.equal(/saveTab|saveReply/.test(body), false, 'a watcher that saves on its own');
        }
    });
});

describe('extension reads no reply body on its own (DOM stand-in)', () => {
    it('startup, a grant, a revocation and a navigation send no capture', async () => {
        const world = createWorld();
        const root = node({
            tag: 'div',
            id: 'main-outlet',
            children: [
                node({ tag: 'h1', text: '一条回复该记楼号还是链接' }),
                node({
                    tag: 'article',
                    id: 'post_15',
                    children: [node({ tag: 'div', cls: ['cooked'], text: '一条完整回复。' })],
                }),
            ],
        });
        resetTextReads();
        await world.boot();
        world.openTab({ url: 'https://linux.do/t/topic/1234', root });
        await world.quiesce();

        world.grant('linuxdo');
        await world.quiesce();
        world.revoke('linuxdo');
        await world.quiesce();
        world.navigate({ url: 'https://linux.do/t/topic/1235', root });
        await world.quiesce();
        await world.startBrowser();
        await world.quiesce();

        // An origin comparison is what arming a live tab costs; only a capture intent reads a body.
        assert.deepEqual(world.bodyReads(), [], 'a reply body was read without the user asking');
        assert.deepEqual(textReads(), []);
        assert.equal(world.sends.length, 0);
    });
});
