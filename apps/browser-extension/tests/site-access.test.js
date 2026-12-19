// Copyright (c) 2026. 千诚. Licensed under GPL v3

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import {
    ALL_WEBSITE_ORIGINS,
    allWebsitesGranted,
    requestAllWebsites,
    watchPermissionChanges,
} from '../src/site-access.js';

const MANIFEST = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));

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
        contains: async (permissions) => permissions.origins.every((origin) => origins.has(origin)),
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

describe('user manages one browser permission for all web pages', () => {
    it('user can request HTTP and HTTPS pages when the extension declares those origins', () => {
        assert.deepEqual(ALL_WEBSITE_ORIGINS, ['http://*/*', 'https://*/*']);
        assert.deepEqual(MANIFEST.optional_host_permissions, ALL_WEBSITE_ORIGINS);
        assert.deepEqual(MANIFEST.permissions, [
            'activeTab',
            'scripting',
            'storage',
            'contextMenus',
            'nativeMessaging',
        ]);
    });

    it('user sees website access as granted when both web schemes are approved', async () => {
        const permissions = fakePermissions({ granted: [...ALL_WEBSITE_ORIGINS] });

        assert.equal(await allWebsitesGranted(permissions), true);
    });

    it('user sees website access as ungranted when only one web scheme is approved', async () => {
        const permissions = fakePermissions({ granted: ['https://*/*'] });

        assert.equal(await allWebsitesGranted(permissions), false);
    });

    it('user gets one request for every web page when they approve access', async () => {
        const permissions = fakePermissions();

        const outcome = await requestAllWebsites(permissions, { userGesture: true });

        assert.equal(outcome, 'granted');
        assert.deepEqual(permissions.calls, [ALL_WEBSITE_ORIGINS]);
        assert.equal(await allWebsitesGranted(permissions), true);
    });

    it('user cannot request all web pages without clicking the permission control', async () => {
        const permissions = fakePermissions();

        for (const options of [undefined, {}, { userGesture: false }]) {
            await assert.rejects(
                () => requestAllWebsites(permissions, options),
                (error) => error.code === 'requires-gesture'
            );
        }

        assert.deepEqual(permissions.calls, []);
    });

    it('user sees denied website access when they reject the browser prompt', async () => {
        const permissions = fakePermissions({ answer: false });

        const outcome = await requestAllWebsites(permissions, { userGesture: true });

        assert.equal(outcome, 'denied');
        assert.equal(await allWebsitesGranted(permissions), false);
    });

    it('user sees permission revocation when the browser removes website access', async () => {
        const permissions = fakePermissions({ granted: [...ALL_WEBSITE_ORIGINS] });
        let rechecks = 0;
        const stop = watchPermissionChanges(permissions, () => {
            rechecks += 1;
        });

        assert.equal(await allWebsitesGranted(permissions), true);

        permissions.events.removed[0]([
            { permissions: { origins: ['https://*/*'] }, wasRemoved: true },
        ]);
        permissions.origins.delete('https://*/*');

        assert.equal(await allWebsitesGranted(permissions), false);
        assert.equal(rechecks, 1);

        stop();

        assert.deepEqual(permissions.events.removed, []);
        assert.deepEqual(permissions.events.added, []);
        assert.equal(rechecks, 1);
    });

    it('user still gets permission changes from browsers that expose one change event', () => {
        const permissions = fakePermissions({ legacy: true });
        let rechecks = 0;
        const stop = watchPermissionChanges(permissions, () => {
            rechecks += 1;
        });

        assert.equal(permissions.events.changed.length, 1);

        permissions.events.changed[0]({ attributes: { permissions: ['https://*/*'] } });
        stop();

        assert.equal(rechecks, 1);
        assert.deepEqual(permissions.events.changed, []);
    });
});
