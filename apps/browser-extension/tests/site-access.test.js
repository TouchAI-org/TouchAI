// Copyright (c) 2026. 千诚. Licensed under GPL v3

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { KNOWLEDGE_SITES } from '../src/config.js';
import {
    SITE_ORIGINS,
    grantedSites,
    requestSite,
    watchPermissionChanges
} from '../src/site-access.js';

const MANIFEST = JSON.parse(
    readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')
);

function fakePermissions({ granted = [], answer = true, legacy = false } = {}) {
    const origins = new Set(granted);
    const calls = [];
    const events = { added: [], removed: [], changed: [] };
    const on = (name) => ({
        addListener: (handler) => events[name].push(handler),
        removeListener: (handler) => {
            events[name] = events[name].filter((fn) => fn !== handler);
        },
    });
    return {
        calls,
        events,
        origins,
        contains: async (permissions) =>
            permissions.origins.every((origin) => origins.has(origin)),
        request: async (permissions) => {
            calls.push(permissions.origins);
            if (answer) for (const origin of permissions.origins) origins.add(origin);
            return answer;
        },
        onAdded: legacy ? undefined : on('added'),
        onRemoved: legacy ? undefined : on('removed'),
        onChanged: on('changed'),
    };
}

describe('extension asks the browser only for the sites the manifest already offers', () => {
    it('extension offers exactly the optional origins the manifest declares', () => {
        const declared = [...MANIFEST.optional_host_permissions].sort();
        const grouped = Object.values(SITE_ORIGINS).flat().sort();

        assert.deepEqual(grouped, declared);
        assert.deepEqual(Object.keys(SITE_ORIGINS).sort(), [...KNOWLEDGE_SITES].sort());
        assert.equal(new Set(grouped).size, grouped.length, 'an origin may not sit in two sites');
    });

    it('extension never widens a host pattern beyond the scheme the manifest uses', () => {
        for (const origins of Object.values(SITE_ORIGINS)) {
            for (const origin of origins) {
                assert.match(origin, /^https:\/\/[^*]+\/\*$/u, origin);
            }
        }
        assert.deepEqual(MANIFEST.permissions, [
            'activeTab',
            'scripting',
            'storage',
            'contextMenus',
            'nativeMessaging',
        ]);
    });

    it('user counts YouTube watch and short links as one site to authorise', () => {
        assert.deepEqual([...SITE_ORIGINS['youtube.com']].sort(), [
            'https://www.youtube.com/*',
            'https://youtu.be/*',
        ]);
    });

    it('user is asked for a site only from an explicit click', async () => {
        const permissions = fakePermissions();

        const outcome = await requestSite(permissions, 'x.com', { userGesture: true });

        assert.equal(outcome, 'granted');
        assert.deepEqual(permissions.calls, [['https://x.com/*']]);
    });

    it('user is refused an automatic permission request that has no click behind it', async () => {
        const permissions = fakePermissions();

        for (const options of [undefined, {}, { userGesture: false }]) {
            await assert.rejects(
                () => requestSite(permissions, 'linux.do', options),
                (error) => error.code === 'requires-gesture'
            );
        }
        await assert.rejects(
            () => requestSite(permissions, 'evil.example', { userGesture: true }),
            (error) => error.code === 'unknown-site'
        );

        assert.deepEqual(permissions.calls, []);
    });

    it('user sees a refused request as refused and stays able to save by hand', async () => {
        const permissions = fakePermissions({ answer: false });

        const outcome = await requestSite(permissions, 'v2ex.com', { userGesture: true });
        const granted = await grantedSites(permissions);

        assert.equal(outcome, 'denied');
        assert.deepEqual(granted, []);
    });

    it('user is only listed as authorised once every origin of that site is granted', async () => {
        const permissions = fakePermissions({ granted: ['https://www.youtube.com/*'] });

        assert.deepEqual(await grantedSites(permissions), []);

        permissions.origins.add('https://youtu.be/*');

        assert.deepEqual(await grantedSites(permissions), ['youtube.com']);
    });

    it('user is told to re-check the moment the browser reports a grant was removed', async () => {
        const permissions = fakePermissions({
            granted: ['https://x.com/*', 'https://linux.do/*'],
        });
        let rechecks = 0;
        const stop = watchPermissionChanges(permissions, () => {
            rechecks += 1;
        });

        assert.deepEqual(await grantedSites(permissions), ['linux.do', 'x.com']);

        permissions.events.removed[0]([
            { permissions: { origins: ['https://x.com/*'] }, wasRemoved: true },
        ]);
        permissions.origins.delete('https://x.com/*');
        const granted = await grantedSites(permissions);

        assert.equal(rechecks, 1);
        assert.deepEqual(granted, ['linux.do']);

        stop();

        assert.deepEqual(permissions.events.removed, []);
        assert.deepEqual(permissions.events.added, []);
        assert.equal(rechecks, 1, 'user stops hearing about grants after unsubscribing');
    });

    it('user still gets a re-check when the browser only offers onChanged', async () => {
        const permissions = fakePermissions({ legacy: true });
        let rechecks = 0;
        const stop = watchPermissionChanges(permissions, () => {
            rechecks += 1;
        });

        assert.equal(permissions.events.changed.length, 1);

        permissions.events.changed[0]({ attributes: { permissions: ['https://x.com/*'] } });
        stop();

        assert.equal(rechecks, 1);
        assert.deepEqual(permissions.events.changed, []);
    });
});
