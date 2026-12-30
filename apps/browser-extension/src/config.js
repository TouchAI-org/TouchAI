// Copyright (c) 2026. 千诚. Licensed under GPL v3

/** The one storage key this extension owns, holding only the two bounded fields below. */
export const CONFIG_KEY = 'touchai.knowledge.config.v1';
const CONFIG_FIELDS = ['enabled', 'excludedSites'];

export const KNOWLEDGE_SITES = Object.freeze([
    'linux.do',
    'nodeseek.com',
    'v2ex.com',
    'x.com',
    'youtube.com'
]);

/** Automatic linkage is opt-in, so an unreadable or absent entry must read as "off". */
export const DEFAULT_CONFIG = Object.freeze({
    enabled: false,
    excludedSites: Object.freeze([])
});

export function normaliseConfig(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return DEFAULT_CONFIG;
    const { enabled, excludedSites } = value;
    const known =
        Array.isArray(excludedSites) &&
        excludedSites.length <= KNOWLEDGE_SITES.length &&
        excludedSites.every((site) => KNOWLEDGE_SITES.includes(site));
    if (Object.keys(value).length !== CONFIG_FIELDS.length) return DEFAULT_CONFIG;
    if (typeof enabled !== 'boolean' || !known) return DEFAULT_CONFIG;
    return { enabled, excludedSites: [...new Set(excludedSites)] };
}

function validPatch(patch) {
    const keys = Object.keys(patch ?? {});
    if (keys.length === 0 || keys.some((key) => !CONFIG_FIELDS.includes(key))) return false;
    if ('enabled' in patch && typeof patch.enabled !== 'boolean') return false;
    if (
        'excludedSites' in patch &&
        (!Array.isArray(patch.excludedSites) ||
            patch.excludedSites.length > KNOWLEDGE_SITES.length ||
            !patch.excludedSites.every((site) => KNOWLEDGE_SITES.includes(site)))
    ) {
        return false;
    }
    return true;
}

function sameConfig(a, b) {
    const left = [...(a?.excludedSites ?? [])].sort();
    const right = [...(b?.excludedSites ?? [])].sort();
    return (
        a?.enabled === b?.enabled &&
        left.length === right.length &&
        left.every((site, index) => site === right[index])
    );
}

/** Writes queue behind each other and are saved only once storage reads back as them. */
export function createConfigStore({ area }) {
    let config = DEFAULT_CONFIG;
    let known = false;
    let revision = 0;
    // The page quotes a revision, so an adopted value outranks a write that started before it.
    let decisions = 0;
    // Storage holding a different value than before ends any read-back waiting for its own value.
    let changed = 0;
    let queue = Promise.resolve();
    let queued = 0;
    // Reads are numbered when asked, and so are the failures among them.
    let asked = 0;
    let answered = 0;
    const listeners = new Set();

    async function read() {
        const stored = await area.get(CONFIG_KEY);
        return normaliseConfig(stored?.[CONFIG_KEY]);
    }

    async function drain() {
        let tail;
        do {
            tail = queue;
            await tail;
        } while (tail !== queue);
    }

    /** A read speaks for the page only while nothing newer was decided or confirmed meanwhile. */
    function stands(seq, since) {
        return seq >= answered && queued === 0 && since === decisions;
    }

    // A read-back belongs to its own decision, and a newer confirmation of the same value helps it.
    function speaksFor(since, sinceChanged) {
        return queued === 0 && since === decisions && sinceChanged === changed;
    }

    // A sample the page has moved past is answered by the newest observation, never by itself.
    function speaksThroughLatest() {
        return known ? { saved: true } : { saved: false, readable: false };
    }

    function notify(reason) {
        for (const listener of [...listeners]) listener(config, reason);
    }

    function commit(value) {
        const entry = {
            [CONFIG_KEY]: { enabled: value.enabled, excludedSites: [...value.excludedSites] }
        };
        queued += 1;
        queue = queue.then(async () => {
            try {
                await area.set(entry);
            } catch {
                // A refused write shows up as a storage read-back that disagrees.
            } finally {
                queued -= 1;
            }
        });
    }

    // A notice names no writer, so it only says the copy here may be old and storage is asked.
    async function recheck() {
        const since = decisions;
        await drain();
        if (queued > 0 || since !== decisions) return;
        const seq = ++asked;
        let stored;
        try {
            stored = await read();
        } catch {
            // A lost read is news the page must draw, but only while it still speaks for the page.
            if (!stands(seq, since)) return;
            answered = seq;
            if (known) {
                known = false;
                notify('unreadable');
            }
            return;
        }
        if (!stands(seq, since)) return;
        answered = seq;
        const wasKnown = known;
        known = true;
        if (sameConfig(stored, config)) {
            if (!wasKnown) notify('readable');
            return;
        }
        config = stored;
        revision += 1;
        changed += 1;
        notify('value');
    }

    // The copy stays true to storage for the store's whole life, watched or not.
    area.onChanged.addListener((changes) => {
        if (changes && CONFIG_KEY in changes) void recheck();
    });

    return {
        async load() {
            const since = decisions;
            const seq = ++asked;
            let stored;
            try {
                stored = await read();
            } catch (error) {
                // A read the page no longer waits for failed on its own, so it proves nothing here.
                if (stands(seq, since)) {
                    answered = seq;
                    known = false;
                }
                throw error;
            }
            if (!stands(seq, since)) return config;
            answered = seq;
            known = true;
            if (!sameConfig(stored, config)) changed += 1;
            config = stored;
            revision += 1;
            return config;
        },
        get() {
            return config;
        },
        known() {
            return known;
        },
        revision() {
            return revision;
        },
        update(expectedRevision, patch) {
            if (!known) return { ok: false, reason: 'unknown', config, revision };
            if (expectedRevision !== revision) {
                return { ok: false, reason: 'stale', config, revision };
            }
            if (!validPatch(patch)) {
                return { ok: false, reason: 'invalid', config, revision };
            }
            config = normaliseConfig({
                enabled: patch.enabled ?? config.enabled,
                excludedSites: patch.excludedSites ?? config.excludedSites
            });
            revision += 1;
            decisions += 1;
            commit(config);
            return { ok: true, config, revision };
        },
        async flush() {
            const since = decisions;
            const sinceChanged = changed;
            const target = config;
            await drain();
            const seq = ++asked;
            let stored;
            try {
                stored = await read();
            } catch {
                // A read that no longer speaks for the page says nothing about its outcome.
                if (!speaksFor(since, sinceChanged)) return { saved: null };
                if (seq < answered) return speaksThroughLatest();
                answered = seq;
                if (known) {
                    known = false;
                    notify('unreadable');
                }
                return { saved: false, readable: false };
            }
            if (!speaksFor(since, sinceChanged)) return { saved: null };
            if (seq < answered) return speaksThroughLatest();
            answered = seq;
            const wasKnown = known;
            known = true;
            if (sameConfig(stored, target)) {
                if (!wasKnown) notify('readable');
                return { saved: true };
            }
            // Storage disagrees with the newest answer, so the page shows what is really there.
            config = stored;
            revision += 1;
            changed += 1;
            if (!wasKnown) notify('readable');
            return { saved: false };
        },
        watch(onChange) {
            listeners.add(onChange);
            return () => listeners.delete(onChange);
        }
    };
}
