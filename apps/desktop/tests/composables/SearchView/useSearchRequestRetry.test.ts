import { installAttachmentFilesystem, system } from '@tests/utils/attachmentFilesystem';
import { mountComposable } from '@tests/utils/composables';
import { searchRequestFixture } from '@tests/utils/searchRequest';
import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

import { agentApiKey } from '@/app/api/agent';
import { createInputHistorySnapshot, type SessionMessage } from '@/app/api/agent/history';
import { useSearchRequestFlow } from '@/views/SearchView/composables/useSearchRequest';

function pngHeader(width: number, height: number) {
    const bytes = new Uint8Array(24);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(bytes.buffer);
    view.setUint32(8, 13);
    bytes.set([73, 72, 68, 82], 12);
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
}

function installCanvasStub() {
    const context = {
        fillStyle: '',
        globalCompositeOperation: 'source-over',
        fillRect: vi.fn(),
        drawImage: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        stroke: vi.fn(),
        lineCap: '',
        lineJoin: '',
        strokeStyle: '',
        lineWidth: 0,
    };
    const getContext = vi
        .spyOn(HTMLCanvasElement.prototype, 'getContext')
        .mockReturnValue(context as unknown as CanvasRenderingContext2D);
    const toBlob = vi
        .spyOn(HTMLCanvasElement.prototype, 'toBlob')
        .mockImplementation((callback: BlobCallback) =>
            callback(new Blob([pngHeader(100, 100)], { type: 'image/png' }))
        );
    return () => {
        getContext.mockRestore();
        toBlob.mockRestore();
    };
}

function deferredRetryFixture() {
    installAttachmentFilesystem();
    const fixture = searchRequestFixture();
    const startTask = vi.fn();
    const api = { ...fixture.window.api, startTask } as typeof fixture.window.api;
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const baseFetch = globalThis.fetch;
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            if (String(input).includes('/cache/attachments/images/')) {
                entered.resolve();
                await release.promise;
            }
            return baseFetch(input, init);
        })
    );
    const saved = {
        id: 'saved',
        type: 'image' as const,
        path: '/cache/attachments/images/aaa/saved',
        originPath: 'generated:saved',
        name: 'saved.png',
        attachmentId: 4,
        hash: '4'.repeat(64),
        regionStrokes: [{ size: 0.1, points: [{ x: 0.5, y: 0.5 }] }],
    };
    system.files.set(saved.path, pngHeader(100, 100));
    const messages: SessionMessage[] = [
        {
            id: 'user-image',
            role: 'user',
            content: 'Edit this image',
            attachments: [saved],
            parts: [],
            timestamp: 1,
            operation: 'image',
            image: {
                region: {
                    attachmentOriginPath: saved.originPath,
                    attachmentIndex: 0,
                    attachmentRecordId: 4,
                    attachmentHash: saved.hash,
                    width: 100,
                    height: 100,
                },
            },
        },
        { id: 'assistant-image', role: 'assistant', content: '', parts: [], timestamp: 2 },
    ];
    return { api, startTask, entered, release, saved, messages };
}

describe('given an image retry rebuilds its mask', () => {
    it('user switches conversations while a retry rebuilds its mask then the old prompt is not sent into the new conversation', async () => {
        const restoreCanvas = installCanvasStub();
        const { api, startTask, entered, release, messages } = deferredRetryFixture();
        const modelOverride = ref({ modelId: null, providerId: null });
        const view = await mountComposable(
            () =>
                useSearchRequestFlow({
                    modelOverride,
                    clearDraft: () => {},
                    getUnsupportedAttachmentMessage: () => null,
                    getCurrentInputSnapshot: (text) => createInputHistorySnapshot({ text }),
                }),
            (app) => app.provide(agentApiKey, api)
        );
        try {
            await view.result.openSession(7);
            view.result.sessionHistory.value = messages;
            const retrying = view.result.handleRegenerateMessage('assistant-image');
            await entered.promise;
            await view.result.openSession(8);
            release.resolve();
            await retrying;
            expect(startTask).not.toHaveBeenCalled();
        } finally {
            release.resolve();
            view.unmount();
            restoreCanvas();
            vi.unstubAllGlobals();
        }
    });

    it('user clears the conversation while a retry rebuilds its mask then the stale retry is discarded', async () => {
        const restoreCanvas = installCanvasStub();
        const { api, startTask, entered, release, messages } = deferredRetryFixture();
        const modelOverride = ref({ modelId: null, providerId: null });
        const view = await mountComposable(
            () =>
                useSearchRequestFlow({
                    modelOverride,
                    clearDraft: () => {},
                    getUnsupportedAttachmentMessage: () => null,
                    getCurrentInputSnapshot: (text) => createInputHistorySnapshot({ text }),
                }),
            (app) => app.provide(agentApiKey, api)
        );
        try {
            await view.result.openSession(7);
            view.result.sessionHistory.value = messages;
            const retrying = view.result.handleRegenerateMessage('assistant-image');
            await entered.promise;
            view.result.clearSession();
            release.resolve();
            await retrying;
            expect(startTask).not.toHaveBeenCalled();
        } finally {
            release.resolve();
            view.unmount();
            restoreCanvas();
            vi.unstubAllGlobals();
        }
    });
});
