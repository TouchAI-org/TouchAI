// Copyright (c) 2026. 千诚. Licensed under GPL v3

// Stand-in, not Chrome: one vm context per document, so script and reader share a world.
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const EXTENSION_ROOT = fileURLToPath(new URL('..', import.meta.url));
const ORIGIN_BY_SITE = {
    linuxdo: 'https://linux.do/*',
    nodeseek: 'https://www.nodeseek.com/*',
    v2ex: 'https://www.v2ex.com/*',
    x: 'https://x.com/*',
    youtube: 'https://www.youtube.com/*',
};

// The intents a desktop capture may be asked for, which is how a page reader announces itself.
const INTENTS = ['parent', 'selection', 'time', 'reply', 'favorite'];

const reads = [];
let docSeq = 0;
let tabSeq = 0;
// Every boot needs its own service-worker instance, so the sequence spans the whole process.
let importSeq = 0;

function attribute(el, name) {
    if (name === 'id') return el.id || null;
    if (name === 'href') return el.href ?? null;
    return el.attrs[name] ?? null;
}

function notifyAttributeMutation(element, name) {
    const observers = [...(element.ownerDocument?.mutationObservers ?? [])];
    for (const observer of observers) {
        if (!observer.active) continue;
        const watched = observer.targets.some(({ target, options }) => {
            const withinTarget =
                target === element || (options.subtree === true && target.contains(element));
            const attributeAllowed =
                options.attributes === true &&
                (!options.attributeFilter || options.attributeFilter.includes(name));
            return withinTarget && attributeAllowed;
        });
        if (watched)
            observer.callback([{ type: 'attributes', target: element, attributeName: name }]);
    }
}

function matchPredicate(el, text) {
    if (text.startsWith('.')) return el.classes.includes(text.slice(1));
    if (text.startsWith('#')) return el.id === text.slice(1);
    const equal = /^\[([\w-]+)="([^"]*)"\]$/u.exec(text);
    if (equal) return attribute(el, equal[1]) === equal[2];
    const prefix = /^\[([\w-]+)\^="([^"]*)"\]$/u.exec(text);
    if (prefix) return String(attribute(el, prefix[1]) ?? '').startsWith(prefix[2]);
    const contains = /^\[([\w-]+)\*="([^"]*)"\]$/u.exec(text);
    if (contains) return String(attribute(el, contains[1]) ?? '').includes(contains[2]);
    const only = /^\[([\w-]+)\]$/u.exec(text);
    if (only) return attribute(el, only[1]) !== null;
    throw new Error(`fixture selector gap: ${text}`);
}

function matchGroup(el, group) {
    const parts = /^([a-z][a-z0-9-]*)?((?:\[[^\]]*\]|\.[\w-]+|#[-\w]+)*)$/u.exec(group.trim());
    if (!parts || (!parts[1] && !parts[2])) throw new Error(`fixture selector gap: ${group}`);
    if (parts[1] && el.tag !== parts[1]) return false;
    const predicates = parts[2].match(/\[[^\]]*\]|\.[\w-]+|#[-\w]+/gu) ?? [];
    return predicates.every((one) => matchPredicate(el, one));
}

/** A group may be a descendant chain, which the readers use for page titles. */
function matchesSelector(el, selector) {
    return selector
        .split(',')
        .map((one) => one.trim())
        .some((one) => {
            const chain = one.split(/\s+/u);
            if (!matchGroup(el, chain.at(-1))) return false;
            let node = el.parent;
            for (const step of chain.slice(0, -1).reverse()) {
                while (node && !matchGroup(node, step)) node = node.parent;
                if (!node) return false;
                node = node.parent;
            }
            return true;
        });
}

class FakeElement {
    constructor(spec) {
        this.tag = spec.tag ?? 'div';
        this.id = spec.id ?? '';
        this.classes = spec.cls ?? [];
        this.attrs = spec.attrs ?? {};
        this.href = spec.href ?? null;
        this.children = [];
        this.parent = null;
        this.ownerDocument = null;
        this.detached = false;
        this.label = spec.label ?? `${this.tag}${this.id ? `#${this.id}` : ''}`;
        this.visible = spec.text ?? '';
    }

    get innerText() {
        reads.push(this.label);
        return this.visible;
    }

    get textContent() {
        reads.push(this.label);
        return this.visible;
    }

    get isConnected() {
        return !this.detached;
    }

    getAttribute(name) {
        return attribute(this, name);
    }

    setAttribute(name, value) {
        this.attrs[name] = String(value);
        notifyAttributeMutation(this, name);
    }

    get classList() {
        return {
            contains: (name) => this.classes.includes(name),
            add: (...names) => {
                const next = [...new Set([...this.classes, ...names])];
                if (next.length !== this.classes.length) {
                    this.classes = next;
                    notifyAttributeMutation(this, 'class');
                }
            },
            remove: (...names) => {
                const next = this.classes.filter((name) => !names.includes(name));
                if (next.length !== this.classes.length) {
                    this.classes = next;
                    notifyAttributeMutation(this, 'class');
                }
            },
        };
    }

    matches(selector) {
        return matchesSelector(this, selector);
    }

    closest(selector) {
        let node = this;
        while (node) {
            if (node.matches(selector)) return node;
            node = node.parent;
        }
        return null;
    }

    append(child) {
        child.parent = this;
        this.children.push(child);
        if (this.ownerDocument) bind(child, this.ownerDocument);
        return child;
    }

    descend(selector) {
        const found = [];
        for (const child of this.children) {
            if (child.matches(selector)) found.push(child);
            found.push(...child.descend(selector));
        }
        return found;
    }

    querySelector(selector) {
        return this.descend(selector)[0] ?? null;
    }

    querySelectorAll(selector) {
        return this.descend(selector);
    }

    contains(other) {
        let node = other;
        while (node) {
            if (node === this) return true;
            node = node.parent;
        }
        return false;
    }

    detach() {
        if (!this.parent) throw new Error('fixture node has no parent');
        this.parent.children.splice(this.parent.children.indexOf(this), 1);
        this.parent = null;
        this.detached = true;
    }

    /** The site replacing a floor reuses its id, so only the node itself proves identity. */
    replaceWith(other) {
        if (!this.parent) throw new Error('fixture node has no parent');
        const siblings = this.parent.children;
        siblings[siblings.indexOf(this)] = other;
        other.parent = this.parent;
        other.docId = this.docId;
        this.parent = null;
        this.detached = true;
        bind(other, this.ownerDocument);
    }
}

function bind(node, document) {
    node.ownerDocument = document;
    for (const child of node.children) bind(child, document);
}

export function node(spec) {
    // A child may already be a built branch, so it is appended rather than copied.
    const children = (spec.children ?? []).map((one) =>
        one instanceof FakeElement ? one : node(one)
    );
    const built = new FakeElement(spec);
    for (const child of children) built.append(child);
    return built;
}

function matchPatternToRegExp(pattern) {
    const parts = /^([*a-z]+):\/\/([^/]+)(\/.*)$/u.exec(pattern);
    if (!parts) throw new Error(`fixture match pattern gap: ${pattern}`);
    const escape = (value) =>
        value.replace(/[.+?^${}()|[\]\\]/gu, '\\$&').replace(/\*/gu, '[\\s\\S]*');
    const host = parts[2] === '*' ? '[^/]+' : escape(parts[2]);
    return new RegExp(`^${escape(parts[1])}://${host}${escape(parts[3])}$`, 'u');
}

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((ok, no) => {
        resolve = ok;
        reject = no;
    });
    return { promise, resolve, reject };
}

export function resetTextReads() {
    reads.length = 0;
}

export function textReads() {
    return reads.slice();
}

export function createWorld() {
    const world = {
        apiCalls: [],
        menus: [],
        injections: [],
        registrations: new Map(),
        messages: [],
        sends: [],
        titles: [],
        badges: [],
        tabMessages: [],
        tabMessageFailures: 0,
        storageReads: 0,
        storageWrites: 0,
        permissionRequests: 0,
        grants: new Set(),
        // activeTab only: a toolbar click hands this document a one-document, non-persistent pass.
        transient: new Set(),
        docs: [],
        nativeReply: null,
        pending: {
            contains: [],
            inject: [],
            file: [],
            list: [],
            query: [],
            register: [],
            unregister: [],
        },
        holdCounts: {
            contains: 0,
            inject: 0,
            file: 0,
            list: 0,
            query: 0,
            register: 0,
            unregister: 0,
        },
        // Answers the earlier calls of a kind so a later one alone can be frozen.
        skipCounts: {
            contains: 0,
            inject: 0,
            file: 0,
            list: 0,
            query: 0,
            register: 0,
            unregister: 0,
        },
        // Chrome refuses some calls outright, and the teardown paths have to live with that.
        failRules: {
            contains: [],
            inject: [],
            file: [],
            list: [],
            query: [],
            register: [],
            unregister: [],
        },
        listeners: {
            installed: [],
            startup: [],
            menuClicked: [],
            actionClicked: [],
            message: [],
            permissionAdded: [],
            permissionRemoved: [],
            tabUpdated: [],
            tabRemoved: [],
        },
    };
    let waiting = null;

    world.extensionId = 'touchai-fixture';
    world.current = null;
    const stored = {};

    // Chrome answers a function injection only for a tab whose origin the extension holds.
    const permitted = (doc) =>
        world.transient.has(doc.documentId) ||
        [...world.grants].some((pattern) => matchPatternToRegExp(pattern).test(doc.url));

    // A reader is named by the intent it was handed; an origin comparison carries no intent.
    const intentOf = (args) => INTENTS.find((one) => args.includes(one)) ?? null;

    // A held call leaves its work unstarted, so the page is whatever the test made it by release.
    const gate = async (kind, make, args) => {
        const rules = world.failRules[kind] ?? [];
        const doomed = rules.findIndex((one) => one.matches(args));
        if (doomed >= 0) {
            const [failure] = rules.splice(doomed, 1);
            throw new Error(failure.message);
        }
        if (world.skipCounts[kind]) {
            world.skipCounts[kind] -= 1;
            return make();
        }
        if (!world.holdCounts[kind]) return make();
        world.holdCounts[kind] -= 1;
        const holder = deferred();
        world.pending[kind].push({ ...holder, make });
        return holder.promise;
    };

    world.hold = (kind, count = 1) => {
        world.holdCounts[kind] += count;
    };

    /** Lets exactly this many upcoming calls of a kind answer normally before anything is held. */
    world.skip = (kind, count = 1) => {
        world.skipCounts[kind] = count;
    };

    /** Makes the next call of a kind that the test names reject the way Chrome would. */
    world.failNext = (kind, matches, message) => {
        world.failRules[kind].push({ matches, message });
    };

    world.pendingCount = (kind) => world.pending[kind].length;

    world.release = async (kind, index = 0, value) => {
        const queue = world.pending[kind];
        const item = queue[index];
        if (!item) throw new Error(`fixture has no held ${kind} call ${index}`);
        queue.splice(index, 1);
        try {
            item.resolve(value === undefined ? await item.make() : value);
        } catch (error) {
            item.reject(error);
            throw error;
        } finally {
            await world.quiesce();
        }
    };

    world.store = (key, value) => {
        stored[key] = structuredClone(value);
    };

    world.answer = (reply) => {
        world.nativeReply = reply;
    };

    const scriptChrome = (doc) => ({
        runtime: {
            id: world.extensionId,
            onMessage: {
                addListener: (handler) => {
                    (doc.scriptHandlers ??= []).push(handler);
                },
                removeListener: (handler) => {
                    if (doc.scriptHandlers) {
                        doc.scriptHandlers = doc.scriptHandlers.filter((one) => one !== handler);
                    }
                },
            },
            sendMessage: (message) => {
                world.messages.push({ message, sender: senderOf(doc) });
                for (const handler of world.listeners.message) {
                    handler(message, senderOf(doc), () => {});
                }
                return Promise.resolve();
            },
        },
    });

    function senderOf(doc) {
        return {
            id: world.extensionId,
            url: doc.url,
            documentId: doc.documentId,
            frameId: 0,
            tab: { id: doc.tabId },
        };
    }

    const newContext = (doc) => {
        // In a real isolated world the script reaches the extension API through window.chrome.
        doc.window.chrome ??= scriptChrome(doc);
        doc.context = vm.createContext({
            Element: FakeElement,
            MutationObserver: class {
                constructor(callback) {
                    this.callback = callback;
                    this.targets = [];
                    this.active = true;
                    doc.mutationObservers.push(this);
                }

                observe(target, options) {
                    this.targets.push({ target, options });
                }

                disconnect() {
                    this.active = false;
                    const remaining = doc.mutationObservers.filter((one) => one !== this);
                    doc.mutationObservers.splice(0, doc.mutationObservers.length, ...remaining);
                }
            },
            URL,
            crypto: { randomUUID: () => `favorite-${doc.documentId}` },
            document: doc.document,
            location: doc.location,
            window: doc.window,
            chrome: doc.window.chrome,
        });
        doc.scriptHandlers = [];
        return doc.context;
    };

    const openDocument = ({ url, root, title = '', sessionData = new Map() }) => {
        const parsed = new URL(url);
        const doc = {
            documentId: `document-${++docSeq}`,
            tabId: 0,
            url,
            alive: true,
            status: 'complete',
            listeners: new Map(),
            windowListeners: new Map(),
            mutationObservers: [],
            selection: null,
            sessionData,
        };
        const record = (map) => (type, handler, options) => {
            const list = map.get(type) ?? [];
            list.push({ handler, options });
            map.set(type, list);
        };
        const forget = (map) => (type, handler) => {
            const list = map.get(type) ?? [];
            map.set(
                type,
                list.filter((entry) => entry.handler !== handler)
            );
        };
        doc.document = {
            title,
            documentElement: root,
            mutationObservers: doc.mutationObservers,
            addEventListener: record(doc.listeners),
            removeEventListener: forget(doc.listeners),
            querySelector: (selector) =>
                root.matches(selector) ? root : root.querySelector(selector),
            querySelectorAll: (selector) => root.querySelectorAll(selector),
        };
        bind(root, doc.document);
        doc.root = root;
        doc.window = {
            getSelection: () => doc.selection,
            addEventListener: record(doc.windowListeners),
            removeEventListener: forget(doc.windowListeners),
            setTimeout,
            clearTimeout,
        };
        doc.window.sessionStorage = {
            get length() {
                return doc.sessionData.size;
            },
            key(index) {
                return [...doc.sessionData.keys()][index] ?? null;
            },
            getItem(key) {
                return doc.sessionData.has(String(key)) ? doc.sessionData.get(String(key)) : null;
            },
            setItem(key, value) {
                doc.sessionData.set(String(key), String(value));
            },
            removeItem(key) {
                doc.sessionData.delete(String(key));
            },
            clear() {
                doc.sessionData.clear();
            },
        };
        doc.window.top = doc.window;
        doc.window.self = doc.window;
        doc.location = {
            href: url,
            origin: parsed.origin,
            host: parsed.host,
            hostname: parsed.hostname,
            pathname: parsed.pathname,
            hash: parsed.hash,
            search: parsed.search,
        };
        newContext(doc);
        return doc;
    };

    world.applyRegistrations = (doc) => {
        for (const registration of world.registrations.values()) {
            const matched = (registration.matches ?? []).some((pattern) =>
                matchPatternToRegExp(pattern).test(doc.url)
            );
            if (matched) for (const file of registration.js ?? []) world.injectFile(doc, file);
        }
    };

    world.injectFile = (doc, file) => {
        const resolved = path.resolve(EXTENSION_ROOT, file);
        world.injections.push({ documentId: doc.documentId, tabId: doc.tabId, files: [file] });
        if (!fs.existsSync(resolved)) return [];
        vm.runInContext(fs.readFileSync(resolved, 'utf8'), doc.context, { filename: file });
        return [];
    };

    world.openTab = ({ url, root, title = '' }) => {
        const doc = openDocument({ url, root, title });
        doc.tabId = ++tabSeq;
        world.docs.push(doc);
        world.applyRegistrations(doc);
        world.current = doc;
        return { tab: { id: doc.tabId }, doc };
    };

    /** A new document in the same tab is a fresh isolated world with nothing remembered. */
    world.navigateIn = (previous, { url, root, title = '', notify = true }) => {
        if (notify) world.tabsUpdated(previous.tabId, { status: 'loading', url });
        previous.alive = false;
        previous.status = 'loading';
        const doc = openDocument({
            url: url ?? previous.url,
            root,
            title,
            sessionData: previous.sessionData,
        });
        doc.tabId = previous.tabId;
        world.docs.push(doc);
        world.applyRegistrations(doc);
        if (world.current === previous || !world.current?.alive) world.current = doc;
        return doc;
    };

    world.navigate = (options) => world.navigateIn(world.current, options);

    world.grantTransient = (doc) => {
        world.transient.add(doc.documentId);
        return doc;
    };

    /** Only an injection with a capture intent reads reply text; an origin probe does not. */
    world.bodyReads = () => world.injections.filter((one) => one.intent);

    world.listenerCount = (doc, type) =>
        (doc.listeners.get(type) ?? []).length + (doc.windowListeners.get(type) ?? []).length;

    world.captureListenerOptions = (doc, type) =>
        [...(doc.listeners.get(type) ?? []), ...(doc.windowListeners.get(type) ?? [])].map(
            (entry) => entry.options
        );

    world.dispatchContextMenu = (doc, target, { trusted = true } = {}) => {
        const event = {
            type: 'contextmenu',
            target,
            isTrusted: trusted,
            button: 2,
            defaultPrevented: false,
            preventDefault() {
                this.defaultPrevented = true;
            },
        };
        for (const entry of [...(doc.windowListeners.get('contextmenu') ?? [])]) {
            entry.handler(event);
        }
        for (const entry of [...(doc.listeners.get('contextmenu') ?? [])]) {
            entry.handler(event);
        }
        return event;
    };

    world.clickIn = async (doc, target, { trusted = true, path = null, type = 'click' } = {}) => {
        const event = {
            type,
            target,
            isTrusted: trusted,
            composedPath: () => path ?? [target],
        };
        for (const entry of [...(doc.listeners.get(type) ?? [])]) entry.handler(event);
        await world.tick();
    };

    world.fireWindow = (doc, type) => {
        for (const entry of [...(doc.windowListeners.get(type) ?? [])]) entry.handler({ type });
    };

    world.notifyScript = (doc, message) => {
        for (const handler of [...(doc.scriptHandlers ?? [])]) handler(message, {}, () => {});
    };

    world.tick = async (times = 16) => {
        for (let index = 0; index < times; index += 1) await Promise.resolve();
    };

    // Browser operations in this fixture use promises or explicit gates, never wall time.
    world.quiesce = nextTurn;

    const feedbackOnce = async (start) => {
        const holder = deferred();
        waiting = holder.resolve;
        start();
        await holder.promise;
        waiting = null;
        await world.quiesce();
    };

    world.rightClickIn = (doc, target, options) => {
        world.dispatchContextMenu(doc, target, options);
        return world.tick();
    };

    world.rightClick = (target, options) => world.rightClickIn(world.current, target, options);

    world.clickMenu = async (info) => {
        // A tab that moved on is a different document, so a named tabId must still be standing.
        const doc =
            world.docs.find((one) => one.tabId === info.tabId && one.alive) ?? world.current;
        const before = world.sends.length;
        await feedbackOnce(() => {
            for (const handler of world.listeners.menuClicked) {
                handler(
                    {
                        menuItemId: info.menuItemId,
                        selectionText: '',
                        frameId: 0,
                        pageUrl: doc.url,
                        ...info,
                    },
                    { id: doc.tabId }
                );
            }
        });
        return world.sends.slice(before).map((envelope) => envelope.payload);
    };

    world.clickAction = async (overrides = {}) => {
        const before = world.sends.length;
        const doc = world.current;
        // The toolbar click is what activeTab pays for, and only for this document.
        world.transient.add(doc.documentId);
        await feedbackOnce(() => {
            for (const handler of world.listeners.actionClicked) {
                handler({ id: doc.tabId, url: doc.url, ...overrides });
            }
        });
        return world.sends.slice(before).map((envelope) => envelope.payload);
    };

    world.menuItem = (id) => world.menus.find((menu) => menu.id === id) ?? null;

    // Chrome reports a host grant in `origins`; `permissions` only ever names API permissions.
    const permissionEvent = (site, { misplaced = false } = {}) =>
        misplaced
            ? { permissions: [ORIGIN_BY_SITE[site]], origins: [] }
            : { permissions: ['scripting'], origins: [ORIGIN_BY_SITE[site]] };

    world.grant = (site, options = {}) => {
        const event = permissionEvent(site, options);
        if (!options.misplaced) world.grants.add(ORIGIN_BY_SITE[site]);
        for (const handler of world.listeners.permissionAdded) handler(event);
    };

    world.grantAllWebsites = () => {
        const origins = ['http://*/*', 'https://*/*'];
        for (const origin of origins) world.grants.add(origin);
        for (const handler of world.listeners.permissionAdded) {
            handler({ permissions: [], origins });
        }
    };

    world.revoke = (site, options = {}) => {
        const event = permissionEvent(site, options);
        if (!options.misplaced) world.grants.delete(ORIGIN_BY_SITE[site]);
        for (const handler of world.listeners.permissionRemoved) handler(event);
    };

    world.revokeAllWebsites = () => {
        const origins = ['http://*/*', 'https://*/*'];
        for (const origin of origins) world.grants.delete(origin);
        for (const handler of world.listeners.permissionRemoved) {
            handler({ permissions: [], origins });
        }
    };

    world.tabsUpdated = (tabId, changeInfo) => {
        for (const doc of world.docs) {
            if (doc.tabId === tabId && changeInfo?.status) doc.status = changeInfo.status;
        }
        for (const handler of world.listeners.tabUpdated) handler(tabId, changeInfo, {});
    };

    world.closeTab = (tabId) => {
        for (const doc of world.docs) {
            if (doc.tabId !== tabId) continue;
            doc.alive = false;
            doc.status = 'unloaded';
        }
        // A closed tab leaves nothing for the user to point at, so no page stays "current".
        if (world.current?.tabId === tabId) world.current = null;
        for (const handler of world.listeners.tabRemoved) handler(tabId);
    };

    world.deliver = (message, sender) => {
        world.messages.push({ message, sender });
        for (const handler of world.listeners.message) handler(message, sender, () => {});
    };

    // Only a wake-up, so a worker reload never pretends the extension was just installed.
    const importWorker = async () => {
        await import(`../background.js?boot=${++importSeq}`);
    };

    /** Install or update: Chrome fires onInstalled, and that is where the menus are built. */
    world.boot = async (modulePath = '../background.js', details = { reason: 'install' }) => {
        await import(`${modulePath}?boot=${++importSeq}`);
        for (const handler of world.listeners.installed) handler(details);
        await world.tick(40);
        return world;
    };

    /** A browser start with the extension already installed: only onStartup fires. */
    world.startBrowser = async () => {
        for (const list of Object.values(world.listeners)) list.length = 0;
        await importWorker();
        for (const handler of world.listeners.startup) handler();
        await world.tick(40);
        return world;
    };

    /** The service worker losing its memory: fresh module instance, no lifecycle event at all. */
    world.restart = async () => {
        for (const list of Object.values(world.listeners)) list.length = 0;
        await importWorker();
        await world.tick(40);
        return world;
    };

    const api = {
        runtime: {
            id: world.extensionId,
            lastError: null,
            getURL: (file) => `chrome-extension://${world.extensionId}/${file}`,
            onInstalled: { addListener: (handler) => world.listeners.installed.push(handler) },
            onStartup: { addListener: (handler) => world.listeners.startup.push(handler) },
            onMessage: { addListener: (handler) => world.listeners.message.push(handler) },
            connectNative: () => ({
                onMessage: { addListener: (handler) => (world.nativeAck = handler) },
                onDisconnect: { addListener: () => {} },
                postMessage: (envelope) => {
                    world.sends.push(envelope);
                    const fallback = { v: 1, id: envelope.id, ok: true, itemId: 'kb-1' };
                    const answer = world.nativeReply ? world.nativeReply(envelope) : fallback;
                    Promise.resolve(answer).then((reply) =>
                        queueMicrotask(() => world.nativeAck?.(reply))
                    );
                },
            }),
        },
        storage: {
            local: {
                async get(key) {
                    world.storageReads += 1;
                    return key in stored ? { [key]: structuredClone(stored[key]) } : {};
                },
                async set(items) {
                    world.storageWrites += 1;
                    Object.assign(stored, structuredClone(items));
                },
                onChanged: { addListener: () => {}, removeListener: () => {} },
            },
        },
        action: {
            onClicked: { addListener: (handler) => world.listeners.actionClicked.push(handler) },
            setBadgeBackgroundColor: async (options) => {
                world.apiCalls.push({ api: 'setBadgeBackgroundColor', options });
            },
            setBadgeText: async (options) => {
                world.apiCalls.push({ api: 'setBadgeText', options });
                world.badges.push(options.text);
            },
            setTitle: async ({ title }) => {
                world.titles.push(title);
                waiting?.();
            },
        },
        contextMenus: {
            onClicked: { addListener: (handler) => world.listeners.menuClicked.push(handler) },
            removeAll: (done) => {
                world.menus.length = 0;
                done?.();
            },
            create: (item) => {
                world.menus.push(structuredClone(item));
            },
        },
        permissions: {
            contains: (permission) => {
                world.apiCalls.push({ api: 'contains', permission });
                // Chrome answers this call with a plain boolean, never an object.
                return gate(
                    'contains',
                    async () =>
                        permission.origins.every(
                            (origin) =>
                                world.grants.has(origin) ||
                                [...world.grants].some((grant) =>
                                    grant === 'https://*/*'
                                        ? origin.startsWith('https://')
                                        : grant === 'http://*/*' && origin.startsWith('http://')
                                )
                        ),
                    permission
                );
            },
            request: (permission) => {
                world.permissionRequests += 1;
                world.apiCalls.push({ api: 'request', permission });
                return Promise.resolve(true);
            },
            onAdded: { addListener: (handler) => world.listeners.permissionAdded.push(handler) },
            onRemoved: {
                addListener: (handler) => world.listeners.permissionRemoved.push(handler),
            },
        },
        scripting: {
            async executeScript(options) {
                world.apiCalls.push({ api: 'executeScript', options });
                const tabId = options.target?.tabId;
                const held = world.docs.find((one) => one.tabId === tabId && one.alive);
                if (!held) throw new Error('No tab with id');
                // Chrome weighs the grant when it dispatches, so that is when the page is named.
                if (!permitted(held)) throw new Error('Cannot access contents of the page.');
                const wanted = options.target?.documentIds;
                // The script runs in whatever document the tab holds by then, so look again.
                const liveDoc = () => {
                    const doc = world.docs.find((one) => one.tabId === tabId && one.alive);
                    if (!doc) throw new Error('No tab with id');
                    if (wanted && !wanted.includes(doc.documentId)) {
                        throw new Error('No matching document.');
                    }
                    return doc;
                };
                if (options.files) {
                    return gate(
                        'file',
                        async () => {
                            const doc = liveDoc();
                            for (const file of options.files) world.injectFile(doc, file);
                            return [];
                        },
                        options
                    );
                }
                return gate(
                    'inject',
                    async () => {
                        const doc = liveDoc();
                        const source = options.func.toString();
                        const call = (options.args ?? [])
                            .map((value) => JSON.stringify(value))
                            .join(', ');
                        world.injections.push({
                            documentId: doc.documentId,
                            tabId: doc.tabId,
                            args: options.args ?? [],
                            intent: intentOf(options.args ?? []),
                            source,
                        });
                        const result = vm.runInContext(`(${source})(${call})`, doc.context, {
                            filename: 'injected.js',
                        });
                        return [{ frameId: 0, documentId: doc.documentId, result }];
                    },
                    options
                );
            },
            getRegisteredContentScripts: (filter) => {
                const ids = filter?.ids;
                world.apiCalls.push({ api: 'getRegisteredContentScripts', filter });
                return gate(
                    'list',
                    async () =>
                        [...world.registrations.values()].filter(
                            (item) => !ids || ids.includes(item.id)
                        ),
                    filter
                );
            },
            registerContentScripts: (list) => {
                world.apiCalls.push({ api: 'registerContentScripts', list });
                return gate(
                    'register',
                    async () => {
                        for (const item of list) {
                            // Chrome refuses an id it already holds, which the retry path needs.
                            if (world.registrations.has(item.id)) {
                                throw new Error(
                                    `Cannot register a script with the duplicated id: ${item.id}`
                                );
                            }
                            world.registrations.set(item.id, item);
                        }
                    },
                    list
                );
            },
            updateContentScripts: (list) => {
                world.apiCalls.push({ api: 'updateContentScripts', list });
                return gate(
                    'register',
                    async () => {
                        for (const item of list) {
                            // Chrome only changes an id it holds, which is what a reload leaves.
                            if (!world.registrations.has(item.id)) {
                                throw new Error(
                                    `Cannot find a registration with the id: ${item.id}`
                                );
                            }
                            const previous = world.registrations.get(item.id);
                            world.registrations.set(item.id, { ...previous, ...item });
                        }
                    },
                    list
                );
            },
            unregisterContentScripts: (filter) => {
                world.apiCalls.push({ api: 'unregisterContentScripts', filter });
                return gate(
                    'unregister',
                    async () => {
                        const ids = filter?.ids ?? [...world.registrations.keys()];
                        for (const id of ids) {
                            // Chrome answers for an id it never held with an error, not silence.
                            if (!world.registrations.has(id)) {
                                throw new Error(`Cannot find a registration with the id: ${id}`);
                            }
                        }
                        // A rejected call leaves every registration standing, as Chrome does.
                        for (const id of ids) world.registrations.delete(id);
                        // Removing a script never clears a page it already entered.
                    },
                    filter
                );
            },
        },
        tabs: {
            query: (options) => {
                world.apiCalls.push({ api: 'tabs.query', options });
                const patterns = options?.url ? [options.url].flat() : [];
                // Chrome answers ids only, and filters by a url pattern the extension holds.
                const hits = world.docs
                    .filter(
                        (doc) =>
                            doc.alive &&
                            (!options?.status || doc.status === options.status) &&
                            (!patterns.length ||
                                patterns.some((one) => matchPatternToRegExp(one).test(doc.url)))
                    )
                    .map((doc) => ({ id: doc.tabId }));
                // The answer names the tabs matched when asked, so it is fixed before holding.
                if (!patterns.length) return Promise.resolve(hits);
                return gate('query', async () => hits, options);
            },
            sendMessage: (tabId, message) => {
                world.apiCalls.push({ api: 'tabs.sendMessage', tabId, message });
                const doc = world.docs.find((one) => one.tabId === tabId && one.alive);
                const armed = (doc?.scriptHandlers ?? []).length > 0;
                if (!doc || !armed) {
                    world.tabMessageFailures += 1;
                    return Promise.reject(new Error('Could not establish connection.'));
                }
                world.tabMessages.push({ tabId, message });
                world.notifyScript(doc, message);
                return Promise.resolve();
            },
            onUpdated: { addListener: (handler) => world.listeners.tabUpdated.push(handler) },
            onRemoved: { addListener: (handler) => world.listeners.tabRemoved.push(handler) },
        },
    };

    globalThis.chrome = api;
    return world;
}

export const siteOrigins = ORIGIN_BY_SITE;
