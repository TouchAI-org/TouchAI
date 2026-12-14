import { describe, expect, it } from 'vitest';
import { isProxy, reactive } from 'vue';

import { cloneInputHistorySnapshot } from '@/app/api/agent/history';
import { cloneTaskValue } from '@/modules/agent';

describe('given a reactive painted image draft', () => {
    it('user starts an image edit then the task receives a detached snapshot with mask bytes preserved', () => {
        const mask = new Uint8Array([137, 80, 78, 71]);
        const attachment = reactive({
            id: 'painted',
            type: 'image' as const,
            path: '/cache/attachments/images/abc/painted',
            originPath: 'generated:shared',
            name: 'painted.png',
            regionStrokes: [{ size: 0.2, points: [{ x: 0.25, y: 0.5 }] }],
        });
        const input = reactive({
            text: 'Extend it',
            attachments: [attachment],
        });

        const snapshot = cloneInputHistorySnapshot(input);
        expect(snapshot).not.toBeNull();
        expect(isProxy(snapshot!.attachments[0]!.regionStrokes)).toBe(false);
        expect(() => structuredClone(snapshot)).not.toThrow();
        attachment.regionStrokes[0]!.points[0]!.x = 0.75;
        expect(snapshot!.attachments[0]!.regionStrokes?.[0]?.points[0]?.x).toBe(0.25);

        const draft = reactive({
            image: {
                region: {
                    attachmentId: 'painted',
                    mask,
                    strokes: attachment.regionStrokes,
                    width: 100,
                    height: 80,
                },
            },
        });
        const cloned = cloneTaskValue(draft);

        expect(cloned.image.region.mask).toEqual(mask);
        expect(cloned.image.region.mask).not.toBe(mask);
        expect(cloned.image.region.strokes[0]?.points[0]?.x).toBe(0.75);
        expect(isProxy(cloned.image.region.strokes)).toBe(false);
        cloned.image.region.mask[0] = 0;
        expect(mask[0]).toBe(137);
    });
});
