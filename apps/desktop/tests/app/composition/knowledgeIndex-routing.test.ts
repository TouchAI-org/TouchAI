import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

import { hostKnowledgeIndex } from '@/app/composition/knowledgeIndex';
import { createKnowledgeSemanticReader } from '@/modules/knowledge/public';
import { emitWindowEvent, listenWindowEvent } from '@/platform/windows/events';

import type { KnowledgeIndexControlAckEvent } from '../../../src/app/api/windows/eventContracts';
import type { KnowledgeItemSnapshot } from '../../../src/modules/knowledge/contracts';

const CONTROL = 'knowledge-index:control';
const ACK = 'knowledge-index:ack';
const PROGRESS = 'knowledge-index:progress';

/** One saved item with deterministic inference, enough for the owner to report a real build. */
function inMemorySource() {
    const items: readonly KnowledgeItemSnapshot[] = [
        {
            id: 'routing-1',
            site_instance: 'linux.do',
            object_key: 'topic:routing-1',
            target_key: 'whole',
            title: '路由',
            author: null,
            body: '一条正文',
            body_origin: null,
            content_hash: null,
            note: null,
            coverage: 'full',
            open_url: 'https://linux.do/t/routing-1',
            open_precision: 'exact',
            selector_kind: null,
            selector_value: null,
            original_path: null,
            original_mime: null,
            original_bytes: null,
            original_sha256: null,
            saved_at: '2026-12-01T00:00:00.000Z',
            updated_at: '2026-12-01T00:00:00.000Z',
        },
    ];
    return {
        resolveModelId: async () => 'granite-97m',
        listItems: async () => items,
        embed: async (_model: string, texts: readonly string[]) => texts.map(() => [1, 0]),
        loadIndex: async () => null,
        saveIndex: async () => undefined,
    };
}

/** A directed control, which is the only way another window can reach the owner. */
async function sendControl(from: string): Promise<string> {
    const requestId = `directed:${from}`;
    await emitWindowEvent('main', CONTROL, { action: 'poll', requestId, from });
    await flushPromises();
    return requestId;
}

function watchAck(label: string) {
    const seen: KnowledgeIndexControlAckEvent[] = [];
    const attach = listenWindowEvent(label, ACK, (payload) =>
        seen.push(payload as KnowledgeIndexControlAckEvent)
    );
    return { seen, attach };
}

let stopHost: (() => void) | null = null;

afterEach(() => {
    stopHost?.();
    stopHost = null;
});

describe('given the index owner answers the window that asked it', () => {
    it('the settings window sends a control on the native bus then only it is answered', async () => {
        stopHost = hostKnowledgeIndex();
        const settings = watchAck('settings');
        const main = watchAck('main');
        const stops = [await settings.attach, await main.attach];
        const requestId = await sendControl('settings');
        expect(settings.seen.map((ack) => ack.requestId)).toEqual([requestId]);
        expect(main.seen).toEqual([]);
        stops.forEach((stop) => stop());
    });

    it('the main window sends a control on the native bus then only it is answered', async () => {
        stopHost = hostKnowledgeIndex();
        const settings = watchAck('settings');
        const main = watchAck('main');
        const stops = [await settings.attach, await main.attach];
        const requestId = await sendControl('main');
        expect(main.seen.map((ack) => ack.requestId)).toEqual([requestId]);
        expect(settings.seen).toEqual([]);
        stops.forEach((stop) => stop());
    });

    it('a window outside the contract sends a control then no answer reaches any listener', async () => {
        stopHost = hostKnowledgeIndex();
        const settings = watchAck('settings');
        const glow = watchAck('computer-use-glow');
        const stops = [await settings.attach, await glow.attach];
        await sendControl('computer-use-glow');
        expect(glow.seen).toEqual([]);
        expect(settings.seen).toEqual([]);
        stops.forEach((stop) => stop());
    });

    it('a control from the settings window is served once then a real state change reaches every role', async () => {
        stopHost = hostKnowledgeIndex();
        const served: string[] = [];
        const pushed: string[] = [];
        const settings = watchAck('settings');
        const main = watchAck('main');
        const reader = createKnowledgeSemanticReader(inMemorySource());
        const stops = [
            await settings.attach,
            await main.attach,
            await listenWindowEvent('settings', CONTROL, () => served.push('settings')),
            await listenWindowEvent('main', CONTROL, () => served.push('main')),
            await listenWindowEvent('settings', PROGRESS, () => pushed.push('settings')),
            await listenWindowEvent('main', PROGRESS, () => pushed.push('main')),
        ];
        try {
            const requestId = await sendControl('settings');
            // Only the owner role is addressed, so a settings listener never sees the request.
            expect(served).toEqual(['main']);
            expect(settings.seen.map((ack) => ack.requestId)).toEqual([requestId]);
            expect(main.seen).toEqual([]);
            // A poll only reports what the owner holds, so no state push leaves with it.
            expect(pushed).toEqual([]);

            await reader.warm();
            // The owner's own build moved the task, and that state goes to every role.
            expect(new Set(pushed)).toEqual(new Set(['settings', 'main']));
        } finally {
            reader.dispose();
            stops.forEach((stop) => stop());
        }
    });

    it('the owner answers on another topic than it publishes state so a reply cannot look like a push', async () => {
        stopHost = hostKnowledgeIndex();
        const seen: string[] = [];
        const stops = [
            await listenWindowEvent('settings', PROGRESS, () => seen.push('progress')),
            await listenWindowEvent('settings', ACK, () => seen.push('ack')),
        ];
        await sendControl('settings');
        // A state push for everyone travels on its own topic, so this reply is only an answer.
        expect(seen).toEqual(['ack']);
        stops.forEach((stop) => stop());
    });
});
