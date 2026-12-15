// Copyright (c) 2026. 千诚. Licensed under GPL v3

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    CONFIG_KEY,
    DEFAULT_CONFIG,
    KNOWLEDGE_SITES,
    createConfigStore,
    normaliseConfig
} from '../src/config.js';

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

// Bounded stand-in, not chrome.storage.local: stored change, settled promise and event are apart.
// echo 'auto'|'sync'|'after'|'held'|'silent' says when each of those three happens for a write.
function chromeLikeArea({ echo = 'auto' } = {}) {
    const stored = {};
    const listeners = [];
    const writes = [];
    const reads = [];

    function deliver(write) {
        if (!write.landed || write.fired) return;
        write.fired = true;
        const changes = { [write.key]: { oldValue: write.oldValue, newValue: write.newValue } };
        for (const handler of [...listeners]) handler(changes, 'local');
    }

    function land(write) {
        const [key, newValue] = Object.entries(write.change)[0];
        Object.assign(write, {
            key,
            landed: true,
            oldValue: stored[key],
            newValue: structuredClone(newValue)
        });
        stored[key] = write.newValue;
        if (echo === 'sync') deliver(write);
    }

    function finish(write) {
        write.settled = true;
        write.gate.resolve();
        if (echo === 'after') queueMicrotask(() => deliver(write));
    }

    const area = {
        stored,
        writes,
        reads,
        failWrites: false,
        failReads: false,
        holdReads: false,
        async get(key) {
            const read = {
                key,
                at: structuredClone(stored),
                rejected: area.failReads,
                gate: deferred()
            };
            if (area.holdReads) {
                reads.push(read);
                await read.gate.promise;
            }
            // The answer is decided when the read was asked, because a slow read carries the past.
            if (read.rejected || read.fails) throw new Error('io');
            return key in read.at ? { [key]: read.at[key] } : {};
        },
        async set(items) {
            const write = {
                change: structuredClone(items),
                refused: area.failWrites,
                landed: false,
                settled: false,
                fired: false,
                gate: deferred()
            };
            if (write.refused) throw new Error('quota');
            writes.push(write);
            if (echo !== 'held') {
                land(write);
                finish(write);
                if (echo === 'auto') deliver(write);
            }
            await write.gate.promise;
        },
        landWrites() {
            writes.filter((write) => !write.landed).forEach(land);
            return area;
        },
        finishWrites() {
            writes.filter((write) => write.landed && !write.settled).forEach(finish);
            return area;
        },
        deliverEvents() {
            writes.filter((write) => write.landed && !write.fired).forEach(deliver);
            return area;
        },
        releaseRead(index = 0, { fails = false } = {}) {
            const read = reads[index];
            if (read && !read.done) {
                read.done = true;
                read.fails = fails;
                read.gate.resolve();
            }
            return area;
        },
        // One named read may be told to fail while a later or earlier one still answers.
        rejectRead(index = 0) {
            return area.releaseRead(index, { fails: true });
        },
        releaseAllReads() {
            for (const index of reads.keys()) area.releaseRead(index);
            return area;
        },
        openReads() {
            return reads.filter((read) => !read.done).length;
        },
        // Another page: the stored fact first, then the notice, because a notice without a fact
        // is not something Chrome sends.
        externalWrite(value) {
            const newValue = structuredClone(value);
            const oldValue = stored[CONFIG_KEY];
            stored[CONFIG_KEY] = newValue;
            const changes = { [CONFIG_KEY]: { oldValue, newValue: structuredClone(newValue) } };
            for (const handler of [...listeners]) handler(changes, 'local');
            return area;
        },
        onChanged: {
            addListener: (handler) => listeners.push(handler),
            removeListener: (handler) => {
                const index = listeners.indexOf(handler);
                if (index >= 0) listeners.splice(index, 1);
            },
            emit(changes) {
                for (const handler of [...listeners]) handler(changes, 'local');
            }
        }
    };
    return area;
}

describe('user keeps automatic linkage off until they turn it on', () => {
    it('user starts with automatic linkage off and no site excluded', async () => {
        const store = createConfigStore({ area: chromeLikeArea() });

        await store.load();

        assert.deepEqual(store.get(), { enabled: false, excludedSites: [] });
    });

    it('user gets the fail-closed default when the stored shape is broken', () => {
        for (const value of [
            undefined,
            null,
            'yes',
            { enabled: 'yes', excludedSites: [] },
            { enabled: true },
            { enabled: true, excludedSites: 'x.com' },
            { enabled: true, excludedSites: ['evil.example'] },
            { enabled: true, excludedSites: [], queue: ['https://x.com'] }
        ]) {
            assert.deepEqual(normaliseConfig(value), DEFAULT_CONFIG, `for ${typeof value}`);
        }
    });

    it('user stores only the switch and the excluded sites for the five known sites', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();

        const first = store.update(store.revision(), { enabled: true });
        const second = store.update(first.revision, {
            excludedSites: [...first.config.excludedSites, 'x.com', 'x.com']
        });
        await store.flush();

        assert.equal(second.ok, true);
        assert.deepEqual(second.config, { enabled: true, excludedSites: ['x.com'] });
        assert.deepEqual(Object.keys(area.stored[CONFIG_KEY]).sort(), [
            'enabled',
            'excludedSites'
        ]);
        for (const site of area.stored[CONFIG_KEY].excludedSites) {
            assert.ok(KNOWLEDGE_SITES.includes(site));
        }
    });

    it('user is refused a write outside the two bounded fields', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();

        const rejected = store.update(store.revision(), { title: '一篇帖子' });
        const unknownSite = store.update(store.revision(), { excludedSites: ['evil.example'] });
        await store.flush();

        assert.equal(rejected.ok, false);
        assert.equal(rejected.reason, 'invalid');
        assert.equal(unknownSite.ok, false);
        assert.equal(unknownSite.reason, 'invalid');
        assert.equal(area.writes.length, 0);
        assert.deepEqual(store.get(), DEFAULT_CONFIG);
    });

    it('user never sees saved when the write itself failed', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();
        area.failWrites = true;

        store.update(store.revision(), { enabled: true });
        const failed = await store.flush();
        assert.deepEqual(failed, { saved: false });
        assert.deepEqual(store.get(), DEFAULT_CONFIG, 'a write that never landed is not held');
        assert.equal(CONFIG_KEY in area.stored, false);

        area.failWrites = false;
        store.update(store.revision(), { enabled: true, excludedSites: ['v2ex.com'] });
        const recovered = await store.flush();

        assert.deepEqual(recovered, { saved: true });
        assert.deepEqual(area.stored[CONFIG_KEY], {
            enabled: true,
            excludedSites: ['v2ex.com']
        });
    });

    it('user closing the switch wins over a result that started earlier', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();

        const beforeClose = store.update(store.revision(), { enabled: true }).revision;
        const afterExclude = store.update(beforeClose, { excludedSites: ['linux.do'] });
        const afterClose = store.update(afterExclude.revision, { enabled: false });
        const late = store.update(beforeClose, { excludedSites: [] });
        await store.flush();

        assert.deepEqual({ ok: late.ok, reason: late.reason }, { ok: false, reason: 'stale' });
        assert.equal(afterClose.config.enabled, false);
        assert.deepEqual(area.stored[CONFIG_KEY], {
            enabled: false,
            excludedSites: ['linux.do']
        });
    });

    it('user keeps the configuration after the service worker starts again', async () => {
        const area = chromeLikeArea();
        const first = createConfigStore({ area });
        await first.load();
        first.update(first.revision(), { enabled: true, excludedSites: ['youtube.com'] });
        await first.flush();

        const restarted = createConfigStore({ area });
        await restarted.load();

        assert.deepEqual(restarted.get(), { enabled: true, excludedSites: ['youtube.com'] });
    });

    it('user change in another window invalidates a result already on its way', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();
        const seen = [];
        const stop = store.watch((config) => seen.push(config));
        const mine = store.revision();

        area.externalWrite({ enabled: true, excludedSites: [] });
        await settle();
        const late = store.update(mine, { excludedSites: ['x.com'] });
        stop();
        area.externalWrite({ enabled: false, excludedSites: [] });
        await settle();

        assert.deepEqual({ ok: late.ok, reason: late.reason }, { ok: false, reason: 'stale' });
        assert.deepEqual(
            seen,
            [{ enabled: true, excludedSites: [] }],
            'the page stopped being told'
        );
        assert.deepEqual(store.get(), { enabled: false, excludedSites: [] });
    });

    it('user ignores a change to another extension key', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();
        const revision = store.revision();

        area.onChanged.emit({ 'touchai.other': { newValue: { enabled: true } } });
        await settle();

        assert.equal(store.revision(), revision);
    });

    for (const echo of ['sync', 'after']) {
        it(`user sees saved when their own write reports back ${echo}`, async () => {
            const area = chromeLikeArea({ echo });
            const store = createConfigStore({ area });
            await store.load();
            store.watch(() => {});
            const before = store.revision();

            store.update(before, { enabled: true });
            const first = await store.flush();
            await settle();

            assert.deepEqual(first, { saved: true });
            assert.equal(store.revision(), before + 1, 'an own echo is not a second decision');
            assert.deepEqual(store.get(), { enabled: true, excludedSites: [] });
            assert.deepEqual(area.stored[CONFIG_KEY], { enabled: true, excludedSites: [] });
        });

        it(`user turning the switch off again beats its own echo ${echo}`, async () => {
            const area = chromeLikeArea({ echo });
            const store = createConfigStore({ area });
            await store.load();
            store.watch(() => {});

            const on = store.update(store.revision(), { enabled: true });
            const off = store.update(on.revision, { enabled: false });
            const settled = await store.flush();
            await settle();

            assert.equal(off.ok, true);
            assert.equal(off.config.enabled, false);
            assert.deepEqual(settled, { saved: true });
            assert.equal(area.stored[CONFIG_KEY].enabled, false);
            assert.deepEqual(store.get(), { enabled: false, excludedSites: [] });
        });

        it(`user retrying after a refused write reads as saved ${echo}`, async () => {
            const area = chromeLikeArea({ echo });
            const store = createConfigStore({ area });
            await store.load();
            store.watch(() => {});
            area.failWrites = true;

            store.update(store.revision(), { enabled: true });
            const failed = await store.flush();
            assert.deepEqual(failed, { saved: false });

            area.failWrites = false;
            store.update(store.revision(), { enabled: true });
            const recovered = await store.flush();

            assert.deepEqual(recovered, { saved: true });
            assert.deepEqual(store.get(), area.stored[CONFIG_KEY]);
        });
    }

    it('user is not told saved when storage cannot be read back', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();

        store.update(store.revision(), { enabled: true });
        area.failReads = true;

        assert.deepEqual(await store.flush(), { saved: false, readable: false });
    });

    it('user watches another window decide while their own write is on its way', async () => {
        const area = chromeLikeArea({ echo: 'held' });
        const store = createConfigStore({ area });
        await store.load();
        store.watch(() => {});

        store.update(store.revision(), { enabled: true });
        area.externalWrite({ enabled: false, excludedSites: ['x.com'] });
        await settle();

        assert.deepEqual(area.stored[CONFIG_KEY], { enabled: false, excludedSites: ['x.com'] });
        assert.deepEqual(
            store.get(),
            { enabled: true, excludedSites: [] },
            'a write this page still owes is not dropped for a notice'
        );

        area.landWrites();
        area.finishWrites();
        const settled = await store.flush();

        assert.deepEqual(settled, { saved: true });
        assert.deepEqual(store.get(), area.stored[CONFIG_KEY], 'storage decides what is shown');
    });
});

describe('user holds every settings page to what storage actually says', () => {
    it('user has another page write back the exact value this page sent', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();
        const seen = [];
        store.watch((config) => seen.push(config));

        store.update(store.revision(), { enabled: true });
        assert.deepEqual(await store.flush(), { saved: true });
        store.update(store.revision(), { enabled: false });
        assert.deepEqual(await store.flush(), { saved: true });

        area.externalWrite({ enabled: true, excludedSites: [] });
        await settle();

        assert.deepEqual(store.get(), { enabled: true, excludedSites: [] });
        assert.deepEqual(area.stored[CONFIG_KEY], { enabled: true, excludedSites: [] });
        assert.deepEqual(seen, [{ enabled: true, excludedSites: [] }]);
    });

    it('user has another page exclude the site this page just un-excluded', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();
        store.watch(() => {});

        store.update(store.revision(), { enabled: true, excludedSites: ['x.com'] });
        assert.deepEqual(await store.flush(), { saved: true });
        store.update(store.revision(), { excludedSites: [] });
        assert.deepEqual(await store.flush(), { saved: true });

        area.externalWrite({ enabled: true, excludedSites: ['x.com'] });
        await settle();

        assert.deepEqual(store.get(), { enabled: true, excludedSites: ['x.com'] });
    });

    it('user has an external same-value change reach the page after a refused write', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();
        store.watch(() => {});
        area.failWrites = true;

        store.update(store.revision(), { enabled: true });
        assert.deepEqual(await store.flush(), { saved: false });
        assert.equal(store.get().enabled, false);

        area.failWrites = false;
        area.externalWrite({ enabled: true, excludedSites: [] });
        await settle();

        assert.deepEqual(store.get(), { enabled: true, excludedSites: [] });
    });

    it('user toggling the switch ten times still follows another page', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();
        store.watch(() => {});

        let revision = store.revision();
        for (let turn = 0; turn < 10; turn += 1) {
            revision = store.update(revision, { enabled: turn % 2 === 0 }).revision;
            assert.deepEqual(await store.flush(), { saved: true });
        }
        assert.equal(store.get().enabled, false);

        area.externalWrite({ enabled: true, excludedSites: [] });
        await settle();

        assert.equal(store.get().enabled, true, 'a value this page once sent is still news');
    });

    it('user is not led by a notice that names an older stored value', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();
        const seen = [];
        store.watch((config) => seen.push(config));

        area.externalWrite({ enabled: true, excludedSites: [] });
        await settle();
        // A notice queued earlier reaches the page now and describes what storage used to hold.
        area.onChanged.emit({
            [CONFIG_KEY]: { newValue: { enabled: false, excludedSites: ['x.com'] } }
        });
        await settle();

        assert.deepEqual(store.get(), area.stored[CONFIG_KEY], 'storage decides what is shown');
        assert.deepEqual(seen, [{ enabled: true, excludedSites: [] }]);
    });

    it('user is not shown a state storage has not answered yet', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });

        assert.equal(store.known(), false, 'nothing has been read for this window');
        area.failReads = true;
        await assert.rejects(() => store.load());
        assert.equal(store.known(), false);

        area.failReads = false;
        await store.load();

        assert.equal(store.known(), true);
        assert.deepEqual(store.get(), DEFAULT_CONFIG);
    });

    it('user unreadable read-back stops the page asserting until a retry answers', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();
        store.update(store.revision(), { enabled: true });
        area.failReads = true;

        assert.deepEqual(await store.flush(), { saved: false, readable: false });
        assert.equal(store.known(), false, 'a state the page cannot read is not a known state');

        area.failReads = false;

        assert.deepEqual(await store.flush(), { saved: true });
        assert.equal(store.known(), true);
    });

    it('user read-back that started earlier cannot undo the decision after it', async () => {
        const area = chromeLikeArea({ echo: 'silent' });
        const store = createConfigStore({ area });
        await store.load();
        store.watch(() => {});

        store.update(store.revision(), { enabled: true });
        area.holdReads = true;
        const first = store.flush();
        await settle();

        store.update(store.revision(), { enabled: false });
        const second = store.flush();
        await settle();
        assert.equal(area.openReads(), 2, 'both read-backs are still open');

        area.releaseRead(1);
        assert.deepEqual(await second, { saved: true });
        area.releaseRead(0);
        assert.deepEqual(await first, { saved: null }, 'the older read answers nothing now');

        assert.deepEqual(store.get(), { enabled: false, excludedSites: [] });
        assert.deepEqual(area.stored[CONFIG_KEY], { enabled: false, excludedSites: [] });
    });

    it('user slow first read cannot bury a change that arrived while it was open', async () => {
        const area = chromeLikeArea({ echo: 'silent' });
        area.holdReads = true;
        const store = createConfigStore({ area });
        const seen = [];
        const loading = store.load();
        store.watch((config) => seen.push(config));

        area.externalWrite({ enabled: true, excludedSites: ['x.com'] });
        await settle();
        area.releaseAllReads();
        await loading;
        await settle();

        assert.deepEqual(store.get(), { enabled: true, excludedSites: ['x.com'] });
        assert.deepEqual(seen, [{ enabled: true, excludedSites: ['x.com'] }]);
        assert.equal(store.known(), true);
    });

    it('user write queued during an open read-back is not judged by that read', async () => {
        const area = chromeLikeArea({ echo: 'held' });
        const store = createConfigStore({ area });
        await store.load();
        store.watch(() => {});

        store.update(store.revision(), { enabled: true });
        await settle();
        area.landWrites();
        area.finishWrites();
        area.holdReads = true;
        const first = store.flush();
        await settle();

        store.update(store.revision(), { enabled: false });
        await settle();
        area.landWrites();
        area.finishWrites();
        area.releaseAllReads();
        const verdict = await first;
        area.holdReads = false;
        const settled = await store.flush();

        assert.deepEqual(verdict, { saved: null }, 'a newer intent has nothing to do with it');
        assert.deepEqual(settled, { saved: true });
        assert.deepEqual(store.get(), { enabled: false, excludedSites: [] });
    });

    it('user failed read-back does not speak over the write that came after it', async () => {
        const area = chromeLikeArea({ echo: 'silent' });
        const store = createConfigStore({ area });
        await store.load();
        store.watch(() => {});

        store.update(store.revision(), { enabled: true });
        area.holdReads = true;
        area.failReads = true;
        const first = store.flush();
        await settle();

        area.failReads = false;
        area.holdReads = false;
        store.update(store.revision(), { enabled: false });
        const settled = await store.flush();
        area.releaseRead(0);

        assert.deepEqual(await first, { saved: null });
        assert.deepEqual(settled, { saved: true });
        assert.equal(store.known(), true, 'the newer read did answer');
        assert.deepEqual(store.get(), { enabled: false, excludedSites: [] });
    });

    it('user own write reported in any order is never a second decision', async () => {
        for (const echo of ['auto', 'sync', 'after', 'held']) {
            const area = chromeLikeArea({ echo });
            const store = createConfigStore({ area });
            await store.load();
            const seen = [];
            store.watch((config) => seen.push(config));
            const before = store.revision();

            store.update(before, { enabled: true });
            await settle();
            if (echo === 'held') {
                area.landWrites();
                area.finishWrites();
            }
            const verdict = await store.flush();
            if (echo === 'held') area.deliverEvents();
            await settle();

            assert.deepEqual(verdict, { saved: true }, echo);
            assert.equal(store.revision(), before + 1, `${echo} echo is not a second decision`);
            assert.deepEqual(seen, [], echo);
        }
    });

    it('user echo of a write the page already replaced cannot put the old value back', async () => {
        const area = chromeLikeArea({ echo: 'held' });
        const store = createConfigStore({ area });
        await store.load();
        const seen = [];
        store.watch((config) => seen.push(config));

        const on = store.update(store.revision(), { enabled: true });
        await settle();
        area.landWrites();
        area.finishWrites();
        assert.equal(on.revision, store.revision());
        store.update(store.revision(), { enabled: false });
        await settle();
        area.landWrites();
        area.finishWrites();
        area.deliverEvents();
        const settled = await store.flush();
        await settle();

        assert.deepEqual(settled, { saved: true });
        assert.deepEqual(store.get(), { enabled: false, excludedSites: [] });
        assert.deepEqual(seen, [], 'a late notice about a superseded write is not news');
    });

    it('user retry that answered is not undone by the read it replaced', async () => {
        const area = chromeLikeArea({ echo: 'silent' });
        area.holdReads = true;
        area.failReads = true;
        const store = createConfigStore({ area });
        const older = store.load();
        await settle();
        area.failReads = false;
        const newer = store.load();
        await settle();

        area.releaseRead(1);
        assert.deepEqual(await newer, { enabled: false, excludedSites: [] });
        assert.equal(store.known(), true);

        area.releaseRead(0);
        await assert.rejects(() => older);
        assert.equal(store.known(), true, 'a read the page stopped waiting for proved nothing');
        assert.deepEqual(store.get(), { enabled: false, excludedSites: [] });
    });

    it('user late answer cannot restore a state a newer failure lost', async () => {
        const area = chromeLikeArea({ echo: 'silent' });
        area.holdReads = true;
        const store = createConfigStore({ area });
        const older = store.load();
        await settle();
        area.failReads = true;
        const newer = store.load();
        await settle();

        area.releaseRead(1);
        await assert.rejects(() => newer);
        assert.equal(store.known(), false, 'the page failed to read');

        area.releaseRead(0);
        await older;
        assert.equal(store.known(), false, 'an older answer is not proof storage answered');
    });

    it('user read that stayed open cannot overwrite the switch set beside it', async () => {
        const area = chromeLikeArea({ echo: 'held' });
        const store = createConfigStore({ area });
        await store.load();
        const wanted = { enabled: true, excludedSites: ['x.com'] };

        area.holdReads = true;
        const reloading = store.load();
        await settle();
        store.update(store.revision(), wanted);
        await settle();
        area.landWrites();
        area.finishWrites();
        area.releaseRead(0);
        area.holdReads = false;
        area.deliverEvents();
        const shown = await reloading;
        await settle();

        assert.deepEqual(shown, wanted, 'the read yields to what the page decided');
        assert.deepEqual(store.get(), wanted);
        assert.deepEqual(area.stored[CONFIG_KEY], wanted);
    });

    it('user save another page overwrote is not reported as saved', async () => {
        const area = chromeLikeArea({ echo: 'held' });
        const store = createConfigStore({ area });
        await store.load();
        store.watch(() => {});

        store.update(store.revision(), { enabled: true });
        await settle();
        area.landWrites();
        area.finishWrites();
        await settle();
        area.holdReads = true;
        area.externalWrite({ enabled: false, excludedSites: ['x.com'] });
        await settle();
        const settled = store.flush();
        await settle();
        assert.equal(area.openReads(), 2, 'both the revalidation and the read-back are open');
        area.releaseRead(0);
        await settle();
        area.releaseRead(1);
        const verdict = await settled;
        area.holdReads = false;
        await settle();

        assert.notDeepEqual(verdict, { saved: true }, "another page's value is not this save");
        assert.deepEqual(store.get(), { enabled: false, excludedSites: ['x.com'] });
    });

    it('user own confirmation that arrived first still proves the save', async () => {
        for (const wanted of [
            { enabled: true, excludedSites: [] },
            { enabled: false, excludedSites: ['x.com'] }
        ]) {
            const area = chromeLikeArea({ echo: 'held' });
            const store = createConfigStore({ area });
            await store.load();
            store.watch(() => {});
            const patch = wanted.excludedSites.length
                ? { excludedSites: wanted.excludedSites }
                : { enabled: wanted.enabled };

            store.update(store.revision(), patch);
            await settle();
            area.landWrites();
            area.finishWrites();
            area.holdReads = true;
            const settled = store.flush();
            await settle();
            area.deliverEvents();
            await settle();
            area.releaseRead(1);
            await settle();
            area.releaseRead(0);
            area.holdReads = false;

            assert.deepEqual(await settled, { saved: true }, JSON.stringify(wanted));
            assert.deepEqual(store.get(), wanted, JSON.stringify(wanted));
        }
    });

    it('user is told when storage stops answering and answers again', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();
        const reasons = [];
        store.watch((config, reason) => reasons.push(reason));

        area.failReads = true;
        area.externalWrite({ enabled: false, excludedSites: [] });
        await settle();
        assert.equal(store.known(), false);
        assert.deepEqual(reasons, ['unreadable'], 'a lost read is news the page must act on');

        area.failReads = false;
        area.externalWrite({ enabled: false, excludedSites: [] });
        await settle();
        assert.equal(store.known(), true);
        assert.deepEqual(reasons, ['unreadable', 'readable'], 'the same value ends the unknown');
    });

    it('user editing a config storage has not answered writes nothing at all', async () => {
        const area = chromeLikeArea();
        const store = createConfigStore({ area });
        await store.load();
        area.failReads = true;
        area.externalWrite({ enabled: true, excludedSites: ['x.com'] });
        await settle();

        const before = area.writes.length;
        const refused = store.update(store.revision(), { enabled: false });
        assert.equal(refused.ok, false, 'an unreadable config is never edited from a guess');
        assert.equal(refused.reason, 'unknown');
        assert.equal(area.writes.length, before, 'a refused edit sends nothing to storage');

        area.failReads = false;
        assert.deepEqual(await store.flush(), { saved: false });
        assert.deepEqual(store.get(), { enabled: true, excludedSites: ['x.com'] });

        const edit = store.update(store.revision(), { enabled: false });
        assert.equal(edit.ok, true, 'a config storage answered is editable again');
        await settle();
        assert.equal(area.writes.length, before + 1);
        const kept = area.writes.at(-1).change[CONFIG_KEY];
        assert.deepEqual(kept, { enabled: false, excludedSites: ['x.com'] });
    });

    it('user save check that answered last cannot bury a newer lost read', async () => {
        const area = chromeLikeArea({ echo: 'held' });
        const store = createConfigStore({ area });
        await store.load();
        const seen = [];
        store.watch((config, reason) => seen.push(reason));

        store.update(store.revision(), { enabled: true });
        await settle();
        area.landWrites();
        area.finishWrites();
        await settle();
        area.holdReads = true;
        const settled = store.flush();
        await settle();
        area.deliverEvents();
        await settle();
        assert.equal(area.openReads(), 2, 'the read-back and its revalidation are both open');

        area.releaseRead(1, { fails: true });
        await settle();
        assert.equal(store.known(), false, 'the page could not read the newer answer');
        assert.deepEqual(seen, ['unreadable']);

        area.releaseRead(0);
        const verdict = await settled;
        area.holdReads = false;
        await settle();

        assert.deepEqual(
            verdict,
            { saved: false, readable: false },
            'an older sample cannot confirm over the newer failure'
        );
        assert.equal(store.known(), false, 'the newer failure still stands');
        assert.deepEqual(seen, ['unreadable'], 'the older answer adds no news');
    });

    it('user save check that failed last cannot undo an answer that arrived first', async () => {
        const area = chromeLikeArea({ echo: 'held' });
        const store = createConfigStore({ area });
        await store.load();
        const seen = [];
        store.watch((config, reason) => seen.push(reason));

        store.update(store.revision(), { enabled: true });
        await settle();
        area.landWrites();
        area.finishWrites();
        await settle();
        area.holdReads = true;
        area.failReads = true;
        const settled = store.flush();
        await settle();
        area.failReads = false;
        area.deliverEvents();
        await settle();
        area.releaseRead(1);
        await settle();
        assert.equal(store.known(), true, 'the newer read answered the same value');

        area.releaseRead(0, { fails: true });
        const verdict = await settled;
        area.holdReads = false;
        await settle();

        assert.deepEqual(
            verdict,
            { saved: true },
            'the same intent is still proved by the answer that did arrive'
        );
        assert.equal(store.known(), true, 'an older failure cannot reopen the unknown');
        assert.deepEqual(seen, [], 'nothing new happened for the page to be told about');
    });

    it('user older read of a refused write cannot rewrite what storage just proved', async () => {
        const area = chromeLikeArea({ echo: 'held' });
        const store = createConfigStore({ area });
        await store.load();
        const seen = [];
        store.watch((config, reason) => seen.push(reason));

        area.failWrites = true;
        store.update(store.revision(), { enabled: true });
        await settle();
        assert.equal(area.writes.length, 0, 'the refused write never reached storage');
        area.failWrites = false;
        area.holdReads = true;
        const settled = store.flush();
        await settle();
        area.externalWrite({ enabled: true, excludedSites: [] });
        await settle();
        assert.equal(area.openReads(), 2, 'both the read-back and the revalidation are open');
        area.releaseRead(1);
        await settle();
        assert.equal(store.known(), true, 'the newer read confirmed what the user asked for');

        area.releaseRead(0);
        const verdict = await settled;
        area.holdReads = false;
        await settle();

        assert.deepEqual(verdict, { saved: true }, 'storage holds the switch the user wanted');
        assert.deepEqual(
            store.get(),
            { enabled: true, excludedSites: [] },
            'the past sample loses'
        );
        assert.deepEqual(seen, [], 'an older sample is not news about this config');
    });

    it('user save check cannot reopen a config that a newer retry lost', async () => {
        const area = chromeLikeArea({ echo: 'held' });
        const store = createConfigStore({ area });
        await store.load();

        store.update(store.revision(), { enabled: true });
        await settle();
        area.landWrites();
        area.finishWrites();
        await settle();
        area.holdReads = true;
        const settled = store.flush();
        await settle();
        area.failReads = true;
        const reloading = store.load();
        await settle();
        area.releaseRead(1);
        await assert.rejects(() => reloading);
        assert.equal(store.known(), false, 'the retry could not read');

        area.releaseRead(0);
        const verdict = await settled;
        area.holdReads = false;
        await settle();

        assert.notDeepEqual(verdict, { saved: true }, 'the newer loss outranks the older answer');
        assert.deepEqual(verdict, { saved: false, readable: false });
        assert.equal(store.known(), false);
    });

    it('user excluded sites in another order still count as the save they asked', async () => {
        const area = chromeLikeArea({ echo: 'held' });
        const store = createConfigStore({ area });
        await store.load();
        const seen = [];
        store.watch((config, reason) => seen.push(reason));
        const wanted = { enabled: false, excludedSites: ['x.com', 'linux.do'] };

        store.update(store.revision(), wanted);
        await settle();
        area.landWrites();
        area.finishWrites();
        await settle();
        area.holdReads = true;
        const settled = store.flush();
        await settle();
        area.externalWrite({ enabled: false, excludedSites: ['linux.do', 'x.com'] });
        await settle();
        area.releaseRead(1);
        await settle();
        area.releaseRead(0);
        const verdict = await settled;
        area.holdReads = false;
        await settle();

        assert.deepEqual(
            verdict,
            { saved: true },
            'an order the page has never seen is the same set'
        );
        assert.deepEqual(store.get(), wanted, 'the set the user picked is what the page shows');
        assert.deepEqual(seen, [], 'a reordered copy of one set is not a change to announce');
    });
});
