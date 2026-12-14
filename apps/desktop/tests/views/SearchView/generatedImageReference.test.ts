import { describe, expect, it, vi } from 'vitest';

import type { Index } from '@/app/api/attachments/presentation';
import type { PreparedRegionMask } from '@/components/ui/image-generation/region';
import { applyGeneratedImageReference } from '@/views/SearchView/composables/generatedImageReference';

const attachment: Index = {
    id: 'reference-1',
    type: 'image',
    path: '/cache/attachments/images/aaa/reference',
    originPath: 'generated:1:hash',
    name: 'reference.png',
};

function baseOptions() {
    return {
        readBytes: vi.fn(async () => new Uint8Array([1, 2, 3])),
        persistAttachment: vi.fn(async () => attachment),
        isCurrent: () => true,
        commit: vi.fn(),
        onAttachmentError: vi.fn(),
        onRegionError: vi.fn(),
    };
}

describe('given a generated image is referenced in the composer', () => {
    it('user applies a region edit when mask preparation fails then neither the attachment nor the instruction is committed', async () => {
        const options = baseOptions();
        const applied = await applyGeneratedImageReference({
            ...options,
            region: { strokes: [{ size: 0.1, points: [{ x: 0.5, y: 0.5 }] }] },
            instruction: 'Replace the background',
            prepareRegion: vi.fn(async () => {
                throw new Error('mask failed');
            }),
        });

        expect(applied).toBe(false);
        expect(options.commit).not.toHaveBeenCalled();
        expect(options.onRegionError).toHaveBeenCalledOnce();
        expect(options.onAttachmentError).not.toHaveBeenCalled();
    });

    it('user switches models while a reference mask is being prepared then the late result is not committed', async () => {
        const entered = Promise.withResolvers<void>();
        const pending = Promise.withResolvers<PreparedRegionMask>();
        const options = baseOptions();
        let current = true;
        const applying = applyGeneratedImageReference({
            ...options,
            region: { mask: new Uint8Array([1]) },
            prepareRegion: () => {
                entered.resolve();
                return pending.promise;
            },
            isCurrent: () => current,
        });
        await entered.promise;
        current = false;
        pending.resolve({ width: 10, height: 10, mask: new Uint8Array([2]) });

        expect(await applying).toBe(false);
        expect(options.commit).not.toHaveBeenCalled();
    });

    it('user applies a region edit then the attachment mask and instruction commit together', async () => {
        const options = baseOptions();
        const prepared: PreparedRegionMask = {
            width: 10,
            height: 10,
            mask: new Uint8Array([4]),
        };
        const applied = await applyGeneratedImageReference({
            ...options,
            region: { strokes: [{ size: 0.1, points: [{ x: 0.5, y: 0.5 }] }] },
            instruction: 'Replace the background',
            prepareRegion: vi.fn(async () => prepared),
        });

        expect(applied).toBe(true);
        expect(options.commit).toHaveBeenCalledWith({
            attachment,
            region: prepared,
            instruction: 'Replace the background',
        });
    });
});
