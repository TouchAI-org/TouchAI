// Copyright (c) 2026. 千诚. Licensed under GPL v3

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { CONFIG_KEY } from '../src/config.js';

const HTML = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
const SCRIPT = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
const STYLE = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
const FONT = readFileSync(new URL('../fonts/TouchAI-Serif-SC-VF.woff2', import.meta.url));
const FONT_LICENSE = readFileSync(new URL('../fonts/OFL.txt', import.meta.url), 'utf8');
const MANIFEST = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const SCRIPT_ELEMENT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/giu;

function inlineScriptBodies(markup) {
    return [...markup.matchAll(SCRIPT_ELEMENT_RE)]
        .filter((match) => !/\bsrc\s*=/iu.test(match[1]))
        .map((match) => match[2].trim());
}

function node(tag) {
    const el = {
        tag,
        children: [],
        text: '',
        className: '',
        type: '',
        disabled: false,
        hidden: false,
        checked: false,
        indeterminate: false,
        attributes: {},
        listeners: {},
        append: (...items) => el.children.push(...items),
        setAttribute: (name, value) => {
            el.attributes[name] = String(value);
        },
        addEventListener: (name, handler) => {
            el.listeners[name] = handler;
        },
        // A disabled or hidden control gives the user no event to cause, so the mock agrees.
        fire: (name) => (el.disabled || el.hidden ? undefined : el.listeners[name]?.()),
    };
    Object.defineProperty(el, 'textContent', {
        get: () => el.text,
        set: (value) => {
            el.text = String(value);
            el.children = [];
        },
    });
    return el;
}

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function settle() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

// Bounded stand-in, not chrome.storage.local: reads answer with what was held when asked.
// holdSet keeps a write promise open after the value is already in storage, as a slow disk does.
function storageStub(flags) {
    const stored = {};
    const listeners = [];
    const writes = [];
    const held = [];
    const sets = [];
    const fire = (key, oldValue, newValue) => {
        for (const handler of [...listeners]) handler({ [key]: { oldValue, newValue } }, 'local');
    };
    const storage = {
        stored,
        writes,
        reads: held,
        async get(key) {
            const at = structuredClone(stored);
            const rejected = flags.getFails === true;
            if (flags.holdGet === true) {
                const gate = deferred();
                held.push(gate);
                await gate.promise;
            }
            if (rejected) throw new Error('io');
            return key in at ? { [key]: at[key] } : {};
        },
        async set(items) {
            const change = structuredClone(items);
            writes.push(change);
            if (flags.setFails === true) throw new Error('quota');
            const [key, newValue] = Object.entries(change)[0];
            const oldValue = stored[key];
            stored[key] = newValue;
            if (flags.echo !== false) fire(key, oldValue, structuredClone(newValue));
            if (flags.holdSet === true) {
                const gate = deferred();
                sets.push(gate);
                await gate.promise;
            }
        },
        releaseGet(index = 0) {
            const gate = held[index];
            if (gate && !gate.done) {
                gate.done = true;
                gate.resolve();
            }
            return storage;
        },
        releaseGets() {
            for (const index of held.keys()) storage.releaseGet(index);
        },
        finishSets() {
            for (const gate of sets) {
                if (!gate.done) {
                    gate.done = true;
                    gate.resolve();
                }
            }
            return storage;
        },
        externalWrite(value) {
            const newValue = structuredClone(value);
            const oldValue = stored[CONFIG_KEY];
            stored[CONFIG_KEY] = newValue;
            fire(CONFIG_KEY, oldValue, structuredClone(newValue));
        },
        // A change that has happened for storage while this page's notice is still on its way.
        silentWrite(value) {
            stored[CONFIG_KEY] = structuredClone(value);
        },
        onChanged: {
            addListener: (handler) => listeners.push(handler),
            removeListener: (handler) => {
                const index = listeners.indexOf(handler);
                if (index >= 0) listeners.splice(index, 1);
            },
        },
    };
    return storage;
}

let cases = 0;

// The real module runs against a bounded DOM and I/O that answer whenever the test says so.
async function openPage({ answers = [], flags = {} } = {}) {
    const siteOrder = ['Linux.do', 'NodeSeek', 'V2EX', 'X', 'YouTube'];
    const byId = {
        'enabled-site-group': node('section'),
        'disabled-site-group': node('section'),
        'unknown-site-group': node('section'),
        'enabled-sites': node('ul'),
        'disabled-sites': node('ul'),
        'unknown-sites': node('ul'),
        status: node('p'),
        enabled: node('input'),
        retry: node('button'),
        pair: node('button'),
        'pair-status': node('span'),
        'request-all-websites': node('button'),
        'save-current': node('button'),
        'save-status': node('span'),
        'access-status': node('span'),
    };
    const dom = {
        getElementById: (id) => byId[id] ?? null,
        createElement: (tag) => node(tag),
        createTextNode: (text) => ({ text }),
    };
    const storage = storageStub(flags);
    const contains = [];
    const requests = [];
    const requestGates = [];
    const permissionListeners = { added: [], removed: [] };
    const nativeRequests = [];
    const saveMessages = [];
    let allWebsitesGranted = flags.allWebsitesGranted === true;
    let permissionRevision = 0;
    const chrome = {
        runtime: {
            sendMessage: async (message) => {
                saveMessages.push(message);
                if (flags.saveFails === true) throw new Error('bridge unavailable');
                return flags.saveFeedback ?? { tone: 'ok', text: '已保存' };
            },
            connectNative: () => {
                const messageListeners = [];
                return {
                    onMessage: { addListener: (handler) => messageListeners.push(handler) },
                    onDisconnect: { addListener: () => {} },
                    postMessage: (envelope) => {
                        nativeRequests.push(envelope);
                        queueMicrotask(() =>
                            messageListeners.forEach((handler) =>
                                handler({ v: 1, id: envelope.id, ok: true })
                            )
                        );
                    },
                    disconnect: () => {},
                };
            },
        },
        storage: { local: storage },
        permissions: {
            contains: (permission) => {
                if (permission.origins.includes('http://*/*')) {
                    return Promise.resolve(allWebsitesGranted);
                }
                const gate = deferred();
                contains.push(gate);
                const answer = answers.shift();
                if (answer === 'reject') gate.reject(new Error('io'));
                else if (allWebsitesGranted) gate.resolve(true);
                else if (answer !== undefined) gate.resolve(answer);
                return gate.promise;
            },
            // The dialog answers when the user answers, so the test holds the reply too.
            request: (permissions) => {
                requests.push(permissions);
                const gate = deferred();
                requestGates.push(gate);
                const requestedAtRevision = permissionRevision;
                return gate.promise.then((granted) => {
                    if (granted && requestedAtRevision === permissionRevision) {
                        allWebsitesGranted = true;
                    }
                    return granted;
                });
            },
            onAdded: { addListener: (handler) => permissionListeners.added.push(handler) },
            onRemoved: { addListener: (handler) => permissionListeners.removed.push(handler) },
        },
    };
    globalThis.document = dom;
    globalThis.chrome = chrome;
    await import(`../options.js?case=${(cases += 1)}`);
    await settle();
    return {
        flags,
        storage,
        contains,
        requests,
        // The test may queue more answers, because a retry asks the browser again.
        answers,
        status: () => byId.status.text,
        master: byId.enabled,
        retry: byId.retry,
        pair: byId.pair,
        websiteAccess: byId['request-all-websites'],
        accessStatus: () => byId['access-status'].text,
        save: byId['save-current'],
        saveStatus: () => byId['save-status'].text,
        saveMessages,
        pairStatus: () => byId['pair-status'].text,
        nativeRequests,
        enabledSites: () =>
            byId['enabled-sites'].children.map((item) => item.children[0].children[2].text),
        disabledSites: () =>
            byId['disabled-sites'].children.map((item) => item.children[0].children[2].text),
        enabledGroup: byId['enabled-site-group'],
        disabledGroup: byId['disabled-site-group'],
        unknownGroup: byId['unknown-site-group'],
        // Read the page each time, because the assertions happen after later renders.
        get rows() {
            const lists = ['enabled-sites', 'disabled-sites', 'unknown-sites'];
            const rows = lists.flatMap((id) =>
                byId[id].children.map((item) => {
                    const tile = item.children[0];
                    return {
                        site: tile.children[2].text,
                        icon: tile.children[1].src,
                        auth: tile.children[3].title,
                        authText: tile.children[3].text,
                        permissionLabel: tile.children[0].attributes['aria-label'],
                        enabled: tile.children[0],
                    };
                })
            );
            return rows.sort(
                (left, right) => siteOrder.indexOf(left.site) - siteOrder.indexOf(right.site)
            );
        },
        revoke: () => {
            permissionRevision += 1;
            allWebsitesGranted = false;
            permissionListeners.removed.forEach((handler) => handler());
        },
        granted: () => permissionListeners.added.forEach((handler) => handler()),
        // The user's answer to the dialog arrives when the test says it does.
        finishRequest: (index = 0, granted = true) => requestGates[index]?.resolve(granted),
        releaseReads: () => storage.releaseGets(),
        releaseGet: (index) => storage.releaseGet(index),
        finishSets: () => storage.finishSets(),
        externalWrite: (value) => storage.externalWrite(value),
        silentWrite: (value) => storage.silentWrite(value),
    };
}

describe('user opens a settings page that asks for nothing on its own', () => {
    it('user is protected from inline scripts with uppercase tags and attributed end tags', () => {
        assert.deepEqual(inlineScriptBodies(HTML), []);
        assert.deepEqual(inlineScriptBodies('<SCRIPT>unexpected()</SCRIPT>'), ['unexpected()']);
        assert.deepEqual(inlineScriptBodies('<script>unexpected()</script\t\n bar>'), [
            'unexpected()',
        ]);
        assert.match(HTML, /<script src="options\.js" type="module"><\/script>/u);
        assert.ok(!/\son[a-z]+\s*=/u.test(HTML), 'inline event handler found');
        for (const match of HTML.matchAll(/(?:src|href)="([^"]+)"/gu)) {
            assert.ok(!/^[a-z]+:\/\//u.test(match[1]), `remote asset ${match[1]}`);
        }
        assert.ok(!MANIFEST.content_security_policy, 'a page CSP would have been widened');
    });

    it('user sees the bundled serif typeface without a remote font request', () => {
        assert.match(STYLE, /src:\s*url\('fonts\/TouchAI-Serif-SC-VF\.woff2'\) format\('woff2'\)/u);
        assert.match(STYLE, /font-weight:\s*250 900/u);
        assert.equal(FONT.subarray(0, 4).toString('ascii'), 'wOF2');
        assert.match(FONT_LICENSE, /SIL Open Font License,\s*Version 1\.1/u);
    });

    it('user opens TouchAI settings from the toolbar and sees one all-sites permission', () => {
        assert.equal(MANIFEST.action.default_popup, 'options.html');
        assert.deepEqual(MANIFEST.options_ui, { page: 'options.html', open_in_tab: false });
        assert.equal(MANIFEST.permissions.includes('tabs'), false);
        assert.equal(MANIFEST.permissions.includes('webRequest'), false);
        assert.deepEqual(MANIFEST.optional_host_permissions, ['http://*/*', 'https://*/*']);
        assert.match(HTML, /id="save-current"/u);
        assert.match(HTML, /id="request-all-websites"/u);
    });

    it('user sees supported sites in enabled and disabled icon grids', async () => {
        const page = await openPage({ answers: Array(5).fill(false) });

        assert.match(HTML, /<h1 id="linkage-title">收藏接管<\/h1>/u);
        assert.doesNotMatch(HTML, /收藏联动/u);
        assert.doesNotMatch(HTML, /class="connection-row"/u);
        assert.match(HTML, /id="linkage-status"/u);
        assert.match(HTML, /id="enabled-sites" class="site-grid"/u);
        assert.match(HTML, /id="disabled-sites" class="site-grid"/u);
        assert.deepEqual(page.enabledSites(), ['Linux.do', 'NodeSeek', 'V2EX', 'X', 'YouTube']);
        assert.deepEqual(page.disabledSites(), []);
        assert.equal(page.enabledGroup.hidden, false);
        assert.equal(page.disabledGroup.hidden, true);
        assert.ok(page.rows.every((row) => row.auth === '未授权'));
    });

    it('user sees bundled site icons and one concise authorization summary', async () => {
        const page = await openPage({ answers: [true, false, true, false, false] });

        assert.deepEqual(
            page.rows.map((row) => row.icon),
            [
                'icons/sites/linuxdo.png',
                'icons/sites/nodeseek.png',
                'icons/sites/v2ex.jpg',
                'icons/sites/x.png',
                'icons/sites/youtube.png',
            ]
        );
        for (const row of page.rows) {
            const icon = readFileSync(new URL(`../${row.icon}`, import.meta.url));
            assert.ok(['89504e47', 'ffd8ffe0'].includes(icon.subarray(0, 4).toString('hex')));
        }
        assert.equal(page.accessStatus(), '部分授权');
        assert.deepEqual(
            page.rows.map((row) => row.auth),
            ['已授权', '未授权', '已授权', '未授权', '未授权']
        );
        assert.ok(page.rows.every((row) => row.authText === ''));
        assert.deepEqual(
            page.rows.map((row) => row.permissionLabel),
            [
                'Linux.do 收藏接管，已授权',
                'NodeSeek 收藏接管，未授权',
                'V2EX 收藏接管，已授权',
                'X 收藏接管，未授权',
                'YouTube 收藏接管，未授权',
            ]
        );
    });

    it('user distinguishes current site permission from all-sites permission', async () => {
        const page = await openPage({ answers: Array(5).fill(true) });

        assert.equal(page.accessStatus(), '已授权当前站点');
        assert.equal(page.websiteAccess.hidden, false);
    });

    it('user grants website access only after clicking the all-sites control', () => {
        assert.equal(SCRIPT.match(/requestAllWebsites\(/gu)?.length, 1);
        assert.match(SCRIPT, /requestAllWebsites\(chrome\.permissions, \{ userGesture: true \}\)/u);
        assert.match(
            SCRIPT,
            /websiteAccess\.addEventListener\('click', \(\) => void grantAllWebsites\(\)\)/u
        );
        assert.ok(!SCRIPT.includes('chrome.permissions.request'), 'a raw permission request');
    });

    it('user saves the current page from the toolbar popup and sees the desktop response', async () => {
        const page = await openPage();

        await page.save.fire('click');
        await settle();

        assert.deepEqual(page.saveMessages, [{ type: 'touchai-save-current-page' }]);
        assert.equal(page.save.text, '已保存');
        assert.equal(page.saveStatus(), '已保存');
    });

    it('user sees an unsuccessful page save without a false success state', async () => {
        const page = await openPage({
            flags: { saveFeedback: { tone: 'warn', text: '此页面不支持保存' } },
        });

        await page.save.fire('click');
        await settle();

        assert.equal(page.save.text, '此页面不支持保存');
        assert.match(page.save.className, /failure/u);
        assert.equal(page.saveStatus(), '此页面不支持保存');
    });

    it('user sees one shared takeover verification status above the supported sites', () => {
        assert.match(HTML, /id="linkage-status"/u);
        assert.match(HTML, /待验收/u);
        assert.match(SCRIPT, /grantedSites\(chrome\.permissions\)/u);
        assert.match(SCRIPT, /authorized = new Set\(sites\)/u);
        assert.ok(!HTML.includes('收藏联动'), 'the popup uses the takeover name');
        assert.ok(!SCRIPT.includes('真实保存的回执'), 'a single save was promised as proof');
    });

    it('user sees takeover wait for a manual favorite and a verified site response', () => {
        assert.match(HTML, /手动收藏后，站点确认成功才录入/u);
    });

    it('user checks the native connection without sending a knowledge capture', async () => {
        const page = await openPage({ answers: Array(5).fill(false) });

        await page.pair.fire('click');
        await settle();

        assert.equal(page.pairStatus(), '已连接');
        assert.equal(page.nativeRequests.length, 1);
        assert.equal(page.nativeRequests[0].method, 'status');
        assert.equal('payload' in page.nativeRequests[0], false);
        assert.equal(page.storage.writes.length, 0);
    });

    it('user sees every authorization state styled', () => {
        const states = SCRIPT.match(/tile\.auth\.className =[\s\S]*?;/u)?.[0];
        const names = [...states.matchAll(/'([a-z]+)'/gu)].map((match) => match[1]);

        assert.deepEqual(names, ['unknown', 'granted', 'pending']);
        for (const name of names) {
            assert.ok(STYLE.includes('.' + name), name + ' is drawn without a rule');
        }
    });

    it('user moves a site between enabled and disabled icon grids', async () => {
        const page = await openPage({ answers: Array(5).fill(false) });
        const selection = page.rows[3].enabled;

        selection.checked = false;
        await selection.fire('change');
        await settle();

        assert.deepEqual(page.enabledSites(), ['Linux.do', 'NodeSeek', 'V2EX', 'YouTube']);
        assert.deepEqual(page.disabledSites(), ['X']);
        assert.equal(page.disabledGroup.hidden, false);
        assert.deepEqual(page.storage.stored[CONFIG_KEY], {
            enabled: false,
            excludedSites: ['x.com'],
        });

        selection.checked = true;
        await selection.fire('change');
        await settle();

        assert.deepEqual(page.disabledSites(), []);
        assert.equal(page.disabledGroup.hidden, true);
        assert.deepEqual(page.storage.stored[CONFIG_KEY], {
            enabled: false,
            excludedSites: [],
        });
    });

    it('user sees known site access while settings remain unread', async () => {
        const page = await openPage({
            answers: Array(5).fill(true),
            flags: { holdGet: true },
        });

        assert.equal(page.master.disabled, true, 'an unreadable setting is not editable');
        assert.equal(page.master.indeterminate, true, 'an unreadable switch is not drawn off');
        assert.equal(page.rows[0].enabled.indeterminate, true);
        assert.equal(page.rows[0].auth, '已授权');
        assert.equal(page.unknownGroup.hidden, false);
        assert.equal(page.retry.hidden, false, 'the page offers a way to ask again');
        assert.equal(page.storage.writes.length, 0, 'nothing was written behind the read');

        page.master.checked = true;
        await page.master.fire('change');
        page.releaseReads();
        await settle();

        assert.equal(page.master.disabled, false);
        assert.equal(page.storage.writes.length, 0, 'a click while unknown saved nothing');
    });

    it('user sees known site access after a settings read fails', async () => {
        const page = await openPage({ answers: Array(5).fill(true), flags: { getFails: true } });

        assert.equal(page.master.disabled, true);
        assert.match(page.status(), /读不到/u);
        assert.equal(page.retry.hidden, false);
        assert.equal(page.rows[0].enabled.checked, false, 'an unreadable list is not drawn empty');
        assert.equal(page.rows[0].enabled.indeterminate, true);
        assert.equal(page.rows[0].auth, '已授权');

        page.flags.getFails = false;
        await page.retry.fire('click');
        await settle();

        assert.equal(page.master.disabled, false);
        assert.equal(page.master.indeterminate, false);
        assert.equal(page.retry.hidden, true);
        assert.equal(page.status(), '');
        assert.equal(page.storage.writes.length, 0);
    });

    it('user can grant all websites while the settings read is unknown', async () => {
        const page = await openPage({ answers: Array(5).fill(false), flags: { getFails: true } });

        assert.equal(page.websiteAccess.hidden, false);
        assert.equal(page.websiteAccess.disabled, false);

        await page.websiteAccess.fire('click');
        await settle();

        assert.deepEqual(page.requests, [{ origins: ['http://*/*', 'https://*/*'] }]);
    });

    it('page tells the user saved once storage reads the change back', async () => {
        const page = await openPage({ answers: Array(5).fill(true) });

        page.master.checked = true;
        await page.master.fire('change');
        await settle();

        assert.equal(page.status(), '已保存');
        assert.deepEqual(page.storage.stored[CONFIG_KEY], {
            enabled: true,
            excludedSites: [],
        });
        assert.equal(page.master.checked, true);
    });

    it('page never claims saved when the write was refused, then recovers', async () => {
        const page = await openPage({ answers: Array(5).fill(true), flags: { setFails: true } });

        page.master.checked = true;
        await page.master.fire('change');
        await settle();

        assert.equal(page.status(), '未能确认保存，已显示当前设置');
        assert.equal(page.master.checked, false);
        assert.equal(CONFIG_KEY in page.storage.stored, false);

        page.flags.setFails = false;
        page.master.checked = true;
        await page.master.fire('change');
        await settle();

        assert.equal(page.status(), '已保存');
        assert.deepEqual(page.storage.stored[CONFIG_KEY], {
            enabled: true,
            excludedSites: [],
        });
    });

    it('page follows the last of two quick switch clicks instead of the first', async () => {
        const page = await openPage({ answers: Array(5).fill(true) });

        page.master.checked = true;
        await page.master.fire('change');
        page.master.checked = false;
        await page.master.fire('change');
        await settle();

        assert.equal(page.status(), '已保存');
        assert.equal(page.master.checked, false);
        assert.deepEqual(page.storage.stored[CONFIG_KEY], {
            enabled: false,
            excludedSites: [],
        });
    });

    it('page cannot paint an older grant answer after the browser removed it', async () => {
        const pending = [undefined, undefined, undefined, undefined, undefined];
        const page = await openPage({ answers: [...pending, false, false, false, false, false] });

        page.revoke();
        await settle();
        page.contains.slice(0, 5).forEach((gate) => gate.resolve(true));
        await settle();

        assert.equal(page.rows[3].auth, '未授权');
        assert.equal(page.websiteAccess.hidden, false);
    });

    it('page drops an affirmative grant as soon as the browser says it changed', async () => {
        const hung = [undefined, undefined, undefined, undefined, undefined];
        const page = await openPage({ answers: [...Array(5).fill(true), ...hung] });

        assert.equal(page.rows[0].auth, '已授权');

        page.revoke();
        assert.equal(page.rows[0].auth, '未知', 'a slow answer may not keep the old claim');

        page.contains.slice(5).forEach((gate) => gate.resolve(false));
        await settle();

        assert.equal(page.rows[0].auth, '未授权');
    });

    it('page says unknown rather than keeping a grant it can no longer read', async () => {
        const page = await openPage({ answers: Array(5).fill('reject') });

        assert.equal(page.rows[0].auth, '未知');
        assert.match(page.status(), /读不到/u);
    });

    it('page clears its own grant notice when a later query answers', async () => {
        const page = await openPage({
            answers: [...Array(5).fill('reject'), ...Array(5).fill(true)],
        });

        assert.match(page.status(), /授权状态读不到/u);

        page.revoke();
        await settle();

        assert.equal(page.status(), '');
        assert.equal(page.rows[0].auth, '已授权');
        assert.equal(page.websiteAccess.hidden, false, 'old site grants do not mean all websites');
    });

    it('page lets a newer save verdict stand over an older grant answer', async () => {
        const page = await openPage({
            answers: [undefined, undefined, undefined, undefined, undefined],
            flags: {},
        });

        page.master.checked = true;
        await page.master.fire('change');
        await settle();
        assert.equal(page.status(), '已保存');

        page.contains.slice(0, 5).forEach((gate) => gate.resolve(true));
        await settle();

        assert.equal(page.status(), '已保存', 'a grant answer is not news about the save');
    });

    it('page shows a change another window made instead of ignoring it', async () => {
        const page = await openPage({ answers: Array(5).fill(true) });

        page.externalWrite({ enabled: true, excludedSites: ['x.com'] });
        await settle();

        assert.equal(page.master.checked, true);
        assert.equal(page.rows[3].enabled.checked, false);
        assert.match(page.status(), /别处/u);
    });

    it('page shows the switch another page set back to a value this page once sent', async () => {
        const page = await openPage({ answers: Array(5).fill(true) });

        page.master.checked = true;
        await page.master.fire('change');
        await settle();
        page.master.checked = false;
        await page.master.fire('change');
        await settle();
        assert.equal(page.status(), '已保存');

        page.externalWrite({ enabled: true, excludedSites: [] });
        await settle();

        assert.equal(page.master.checked, true, 'storage, not this page history, decides');
        assert.match(page.status(), /别处/u);
    });

    it('user requests both web schemes once from the all-sites control', async () => {
        const page = await openPage({ answers: [true, true, true, true, false] });

        await page.websiteAccess.fire('click');
        page.finishRequest(0, true);
        await settle();

        assert.deepEqual(page.requests, [{ origins: ['http://*/*', 'https://*/*'] }]);
        assert.equal(page.websiteAccess.hidden, true);
    });

    it('page keeps a retry that answered usable over the read it replaced', async () => {
        const page = await openPage({
            answers: Array(5).fill(true),
            flags: { holdGet: true, getFails: true },
        });

        assert.equal(page.master.disabled, true, 'nothing is editable before a read answers');
        page.flags.getFails = false;
        await page.retry.fire('click');
        await settle();
        assert.equal(page.storage.reads.length, 2, 'the retry opened its own read');

        page.releaseGet(1);
        await settle();
        assert.equal(page.master.disabled, false, 'the retry made the page able to edit');
        assert.equal(page.status(), '');

        page.releaseGet(0);
        await settle();

        assert.equal(page.master.disabled, false, 'the older failed read speaks for nothing');
        assert.equal(page.master.indeterminate, false);
        assert.equal(page.status(), '', 'a stale failure is not shown as a live read error');
        assert.equal(page.storage.writes.length, 0);
    });

    it('page retries a lost authorisation read without asking to authorise', async () => {
        const page = await openPage({ answers: Array(5).fill('reject') });

        assert.equal(page.master.disabled, false, 'the settings read itself worked');
        assert.match(page.status(), /授权状态读不到/u);
        assert.equal(page.retry.hidden, false, 'the user has a way to ask the browser again');
        assert.equal(page.retry.text, '重试授权状态');

        page.answers.push(...Array(5).fill(true));
        await page.retry.fire('click');
        await settle();

        assert.equal(page.status(), '');
        assert.equal(page.rows[0].auth, '已授权');
        assert.equal(page.retry.hidden, true);
        assert.equal(page.requests.length, 0, 'a lost read is not a call to authorise again');
        assert.equal(page.storage.writes.length, 0, 'a status retry reads instead of writing');
    });

    it('page one retry recovers both reads the user was told were missing', async () => {
        const page = await openPage({
            answers: Array(5).fill('reject'),
            flags: { getFails: true },
        });

        assert.equal(page.master.disabled, true);
        assert.equal(page.rows[0].auth, '未知');
        assert.equal(page.retry.text, '重试设置和授权状态');

        page.flags.getFails = false;
        page.answers.push(...Array(5).fill(true));
        await page.retry.fire('click');
        await settle();

        assert.equal(page.status(), '');
        assert.equal(page.master.disabled, false);
        assert.equal(page.rows[0].auth, '已授权');
        assert.equal(page.requests.length, 0, 'reading a status is never an authorisation prompt');
    });

    it('user sees known site access while an external setting change is unreadable', async () => {
        const page = await openPage({ answers: Array(5).fill(true) });

        page.flags.getFails = true;
        page.externalWrite({ enabled: true, excludedSites: ['x.com'] });
        await settle();

        assert.equal(page.master.disabled, true, 'a lost config is not offered for editing');
        assert.equal(page.master.indeterminate, true, 'the lost config is not drawn as its past');
        assert.match(page.status(), /读不到/u);
        assert.equal(page.rows[3].enabled.indeterminate, true);
        assert.equal(page.rows[3].auth, '已授权');

        page.master.checked = true;
        await page.master.fire('change');
        await settle();
        assert.equal(page.storage.writes.length, 0, 'a closed switch gives no click to use');

        page.master.disabled = false;
        await page.master.fire('change');
        await settle();

        assert.equal(page.storage.writes.length, 0, 'the handler refuses what it cannot read');
        assert.match(page.status(), /读不到/u);
        assert.deepEqual(page.storage.stored[CONFIG_KEY], {
            enabled: true,
            excludedSites: ['x.com'],
        });
    });

    it('page pure read retry brings back the exclusion it never read', async () => {
        const page = await openPage({ answers: Array(5).fill(true) });
        page.flags.getFails = true;
        page.externalWrite({ enabled: true, excludedSites: ['x.com'] });
        await settle();
        assert.equal(page.storage.writes.length, 0, 'the unknown window wrote nothing');

        page.flags.getFails = false;
        await page.retry.fire('click');
        await settle();

        assert.equal(page.status(), '');
        assert.equal(page.master.checked, true);
        assert.equal(page.rows[3].enabled.checked, false, 'storage answers, so the list is real');

        page.master.checked = false;
        await page.master.fire('change');
        await settle();

        assert.deepEqual(
            page.storage.writes.at(-1)[CONFIG_KEY],
            {
                enabled: false,
                excludedSites: ['x.com'],
            },
            'the switch off keeps an exclusion the page had not read'
        );
    });

    it('page clears the read error when storage answers the same value again', async () => {
        const page = await openPage({ answers: Array(5).fill(true) });

        page.flags.getFails = true;
        page.externalWrite({ enabled: false, excludedSites: [] });
        await settle();
        assert.match(page.status(), /读不到/u);
        assert.equal(page.master.disabled, true);

        page.flags.getFails = false;
        page.externalWrite({ enabled: false, excludedSites: [] });
        await settle();

        assert.equal(page.status(), '', 'the recovery owns the notice it wrote');
        assert.equal(page.master.disabled, false, 'the same value still ends the unknown');
        assert.equal(page.storage.writes.length, 0);
    });

    it('page keeps a save failure visible while an unrelated read recovers', async () => {
        const page = await openPage({ answers: Array(5).fill(true), flags: { setFails: true } });

        page.master.checked = true;
        await page.master.fire('change');
        await settle();
        assert.equal(page.status(), '未能确认保存，已显示当前设置');

        page.externalWrite({ enabled: false, excludedSites: [] });
        await settle();

        assert.equal(
            page.status(),
            '未能确认保存，已显示当前设置',
            'a read is not news about the save'
        );
    });

    it('page does not call a save another page overwrote one that never happened', async () => {
        const page = await openPage({
            answers: Array(5).fill(true),
            flags: { echo: false, holdSet: true },
        });

        page.master.checked = true;
        await page.master.fire('change');
        await settle();
        assert.equal(page.storage.writes.length, 1, 'the page sent its own change');
        page.silentWrite({ enabled: false, excludedSites: ['x.com'] });
        page.finishSets();
        await settle();

        assert.match(page.status(), /未能确认保存/u);
        assert.ok(!/未生效|从未/u.test(page.status()), 'the page cannot know it never landed');
        assert.equal(page.master.checked, false, 'the line points at what storage holds now');
        assert.equal(page.rows[3].enabled.checked, false, 'the other value is shown, not hidden');
        assert.equal(page.requests.length, 0);
    });

    it('page retries the authorisation status while the settings read is still open', async () => {
        const page = await openPage({
            answers: Array(5).fill('reject'),
            flags: { holdGet: true },
        });

        assert.equal(page.retry.text, '重试设置和授权状态');
        assert.equal(page.contains.length, 5, 'the page asked the browser once at startup');

        page.answers.push(...Array(5).fill(true));
        await page.retry.fire('click');
        await settle();

        assert.equal(page.contains.length, 10, 'one click asks both without waiting for either');
        assert.equal(page.rows[0].auth, '已授权');
        assert.equal(page.master.disabled, true, 'the settings are still unread');
        assert.equal(page.retry.text, '重试设置');
        assert.equal(page.requests.length, 0, 'a status retry never asks to authorise');
        assert.equal(page.storage.writes.length, 0);
    });

    it('page recovers the settings while the authorisation status is still open', async () => {
        const page = await openPage({
            answers: Array(5).fill(undefined),
            flags: { getFails: true },
        });

        assert.equal(page.retry.text, '重试设置和授权状态');

        page.flags.getFails = false;
        await page.retry.fire('click');
        await settle();

        assert.equal(page.master.disabled, false, 'a hung status cannot hold the settings back');
        assert.equal(page.status(), '');
        assert.equal(page.rows[0].auth, '未知');
        assert.equal(page.retry.text, '重试授权状态');

        page.contains.slice(5).forEach((gate) => gate.resolve(true));
        await settle();

        assert.equal(page.rows[0].auth, '已授权');
        assert.equal(page.retry.hidden, true);
        assert.equal(page.requests.length, 0);
    });

    it('page brings back the save failure once the settings read is found again', async () => {
        const page = await openPage({ answers: Array(5).fill(true), flags: { setFails: true } });
        const failure = '未能确认保存，已显示当前设置';

        page.master.checked = true;
        await page.master.fire('change');
        await settle();
        assert.equal(page.status(), failure);

        page.flags.getFails = true;
        page.externalWrite({ enabled: false, excludedSites: [] });
        await settle();
        assert.match(page.status(), /读不到/u, 'the blocked edit is what the user must see now');
        assert.equal(page.master.disabled, true);

        page.flags.getFails = false;
        page.externalWrite({ enabled: false, excludedSites: [] });
        await settle();
        assert.equal(
            page.status(),
            failure,
            'a read that came back settles nothing about the save'
        );

        page.flags.getFails = true;
        page.externalWrite({ enabled: false, excludedSites: [] });
        await settle();
        assert.match(page.status(), /读不到/u);

        page.flags.getFails = false;
        await page.retry.fire('click');
        await settle();

        assert.equal(page.status(), failure, 'the retry path keeps the save failure too');
        assert.ok(!page.status().includes('已保存'), 'the refused write is never called a save');
        assert.equal(page.requests.length, 0);
    });

    it('page brings the save failure back once the authorisation status is read', async () => {
        const page = await openPage({ answers: Array(5).fill(true), flags: { setFails: true } });
        const failure = '未能确认保存，已显示当前设置';

        page.master.checked = true;
        await page.master.fire('change');
        await settle();
        assert.equal(page.status(), failure);

        page.answers.push(...Array(5).fill('reject'));
        page.revoke();
        await settle();
        assert.equal(page.rows[0].auth, '未知');
        assert.equal(page.retry.text, '重试授权状态');

        page.answers.push(...Array(5).fill(true));
        await page.retry.fire('click');
        await settle();

        assert.equal(page.status(), failure, 'a status round trip says nothing about the save');
        assert.equal(page.requests.length, 0, 'the retry only read the status back');
        assert.equal(page.storage.writes.length, 1);
    });

    it('page stops claiming an authorisation the browser has taken back', async () => {
        const page = await openPage({ answers: Array(5).fill(false) });

        await page.websiteAccess.fire('click');
        page.finishRequest(0, true);
        await settle();
        page.contains.slice(5).forEach((gate) => gate.resolve(true));
        await settle();

        assert.equal(page.rows[3].auth, '已授权');
        assert.equal(page.status(), '', 'the row says the grant, so no line has to repeat it');
        assert.ok(!/联动/u.test(page.status()), 'a grant is never drawn as a working linkage');

        page.revoke();
        assert.equal(page.rows[3].auth, '未知');
        assert.ok(!/已授权/u.test(page.status()), 'a revoked grant is not still being claimed');

        page.contains.slice(10).forEach((gate) => gate.resolve(false));
        await settle();

        assert.equal(page.rows[3].auth, '未授权');
        assert.ok(!/浏览器已授权/u.test(page.status()), 'the stale claim stays gone');
        assert.equal(page.status(), '');
    });

    it('page keeps a lost authorisation read from reviving the grant it once showed', async () => {
        const page = await openPage({ answers: Array(5).fill(false) });

        await page.websiteAccess.fire('click');
        page.finishRequest(0, true);
        await settle();
        page.contains.slice(5).forEach((gate) => gate.resolve(true));
        await settle();
        assert.equal(page.rows[3].auth, '已授权');

        page.answers.push(...Array(5).fill('reject'));
        page.revoke();
        await settle();
        assert.match(page.status(), /授权状态读不到/u);
        assert.equal(page.rows[3].auth, '未知');

        page.answers.push(...Array(5).fill(false));
        await page.retry.fire('click');
        await settle();

        assert.equal(page.status(), '', 'a read that came back is not a grant');
        assert.equal(page.rows[3].auth, '未授权');
        assert.equal(page.requests.length, 1, 'the retry read the status instead of asking again');
        assert.equal(page.storage.writes.length, 0);
    });

    it('page lets the row speak for a refusal instead of keeping the old answer', async () => {
        const page = await openPage({ answers: Array(5).fill(false) });

        await page.websiteAccess.fire('click');
        page.finishRequest(0, false);
        await settle();
        page.contains.slice(5).forEach((gate) => gate.resolve(false));
        await settle();

        assert.equal(page.rows[3].auth, '未授权');
        assert.equal(page.status(), '', 'a refusal needs no second line');

        page.answers.push(...Array(5).fill(true));
        page.granted();
        await settle();

        assert.equal(page.rows[3].auth, '已授权');
        assert.ok(!/未授权/u.test(page.status()), 'the older refusal is not kept as a verdict');
        assert.equal(page.status(), '');
    });

    it('page lets the newest status answer outrank a request reply that lands late', async () => {
        const page = await openPage({ answers: Array(5).fill(false) });

        await page.websiteAccess.fire('click');
        await settle();
        page.revoke();
        page.contains.slice(5).forEach((gate) => gate.resolve(false));
        await settle();
        page.finishRequest(0, true);
        await settle();
        page.contains.slice(10).forEach((gate) => gate.resolve(false));
        await settle();

        assert.equal(page.rows[3].auth, '未授权', 'the browser answer, not the old click, decides');
        assert.equal(page.status(), '', 'a late grant reply writes no verdict');
        assert.equal(page.requests.length, 1);
    });

    it('page keeps the save failure through a grant round trip', async () => {
        const page = await openPage({ answers: Array(5).fill(false), flags: { setFails: true } });
        const failure = '未能确认保存，已显示当前设置';

        page.master.checked = true;
        await page.master.fire('change');
        await settle();
        assert.equal(page.status(), failure);

        await page.websiteAccess.fire('click');
        page.finishRequest(0, true);
        await settle();
        page.contains.slice(5).forEach((gate) => gate.resolve(true));
        await settle();

        assert.equal(page.status(), failure, 'a grant answer is not news about the save');
        assert.equal(page.rows[3].auth, '已授权');

        page.answers.push(...Array(5).fill(false));
        page.revoke();
        await settle();

        assert.equal(page.status(), failure, 'the save failure outlives the status change');
        assert.equal(page.requests.length, 1);
    });
});
