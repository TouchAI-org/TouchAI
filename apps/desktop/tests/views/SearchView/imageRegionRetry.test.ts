import { installAttachmentFilesystem, system } from '@tests/utils/attachmentFilesystem';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SessionMessage } from '@/app/api/agent/history';
import type { AttachmentReference } from '@/modules/agent/contracts';
import { retryImageSettings } from '@/views/SearchView/composables/useSearchRequest';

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

function createCanvasStub() {
    const context = {
        canvas: undefined as unknown as HTMLCanvasElement,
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
    const createElement = document.createElement.bind(document);
    const canvasSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName) => {
        if (tagName === 'canvas') {
            const canvas = {
                width: 0,
                height: 0,
                getContext: () => context,
                toBlob: (callback: (blob: Blob | null) => void) =>
                    callback(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })),
            } as unknown as HTMLCanvasElement;
            context.canvas = canvas;
            return canvas;
        }
        return createElement(tagName);
    });
    return { context, canvasSpy };
}

function attachment(
    id: string,
    path: string,
    overrides: Partial<AttachmentReference> = {}
): AttachmentReference {
    return {
        id,
        type: 'image',
        path,
        originPath: `generated:${id}`,
        name: `${id}.png`,
        ...overrides,
    };
}

function imageMessage(
    attachments: AttachmentReference[],
    image: NonNullable<SessionMessage['image']>
): SessionMessage {
    return {
        id: 'user-1',
        role: 'user',
        content: 'Extend the image',
        attachments,
        parts: [],
        timestamp: 1,
        operation: 'image',
        image,
    };
}

beforeEach(() => {
    installAttachmentFilesystem();
});

describe('given a failed image edit is regenerated', () => {
    it('user retries an expanded edit after normalisation then the mask uses the saved attachment dimensions', async () => {
        const { context, canvasSpy } = createCanvasStub();
        try {
            const saved = attachment('image-b', '/cache/attachments/images/abc/saved', {
                attachmentId: 7,
                hash: 'a'.repeat(64),
            });
            system.files.set(saved.path, pngHeader(2000, 686));

            const result = await retryImageSettings(
                imageMessage([saved], {
                    count: 1,
                    size: '1536x864',
                    quality: 'high',
                    region: {
                        attachmentOriginPath: saved.originPath,
                        attachmentIndex: 0,
                        attachmentRecordId: 7,
                        attachmentHash: saved.hash,
                        width: 2000,
                        height: 686,
                        expand: { x: 400, y: 0, width: 1600, height: 686 },
                    },
                })
            );

            expect(result).toMatchObject({
                ok: true,
                image: {
                    count: 1,
                    size: '1536x864',
                    quality: 'high',
                    region: {
                        attachmentId: 'image-b',
                        width: 2000,
                        height: 686,
                        expand: { x: 400, y: 0, width: 1600, height: 686 },
                    },
                },
            });
            expect(context.fillRect).toHaveBeenCalledWith(400, 0, 1600, 686);
            if (result.ok) {
                expect(result.image?.region?.mask.byteLength).toBeGreaterThan(0);
            }
        } finally {
            canvasSpy.mockRestore();
        }
    });

    it('user retries when two references came from the same generated image then the recorded attachment is rebuilt', async () => {
        const { canvasSpy } = createCanvasStub();
        try {
            const first = attachment('first', '/cache/attachments/images/aaa/first', {
                originPath: 'generated:shared',
                attachmentId: 1,
                hash: '1'.repeat(64),
            });
            const second = attachment('second', '/cache/attachments/images/bbb/second', {
                originPath: 'generated:shared',
                attachmentId: 2,
                hash: '2'.repeat(64),
                regionStrokes: [{ size: 0.1, points: [{ x: 0.5, y: 0.5 }] }],
            });
            system.files.set(first.path, pngHeader(100, 100));
            system.files.set(second.path, pngHeader(2000, 686));

            const result = await retryImageSettings(
                imageMessage([first, second], {
                    region: {
                        attachmentOriginPath: 'generated:shared',
                        attachmentIndex: 1,
                        attachmentRecordId: 2,
                        attachmentHash: second.hash,
                        width: 2000,
                        height: 686,
                    },
                })
            );

            expect(result).toMatchObject({
                ok: true,
                image: {
                    region: {
                        attachmentId: 'second',
                        width: 2000,
                        height: 686,
                    },
                },
            });
        } finally {
            canvasSpy.mockRestore();
        }
    });

    it('user retries an old masked edit with ambiguous references then receives an explicit failure instead of a full-image generation', async () => {
        const first = attachment('first', '/cache/attachments/images/aaa/first', {
            originPath: 'generated:shared',
            regionStrokes: [{ size: 0.1, points: [{ x: 0.25, y: 0.25 }] }],
        });
        const second = attachment('second', '/cache/attachments/images/bbb/second', {
            originPath: 'generated:shared',
            regionStrokes: [{ size: 0.1, points: [{ x: 0.75, y: 0.75 }] }],
        });

        const result = await retryImageSettings(
            imageMessage([first, second], {
                region: {
                    attachmentOriginPath: 'generated:shared',
                    width: 100,
                    height: 100,
                },
            })
        );

        expect(result).toEqual({ ok: false, messageKey: 'imageEdit.regionUnavailable' });
    });

    it('user retries an old masked edit that stored no strokes or expansion then receives an explicit failure', async () => {
        const saved = attachment('saved', '/cache/attachments/images/aaa/saved', {
            attachmentId: 4,
            hash: '4'.repeat(64),
        });
        system.files.set(saved.path, pngHeader(100, 100));

        const result = await retryImageSettings(
            imageMessage([saved], {
                region: {
                    attachmentOriginPath: saved.originPath,
                    attachmentRecordId: 4,
                    attachmentHash: saved.hash,
                    width: 100,
                    height: 100,
                },
            })
        );

        expect(result).toEqual({ ok: false, messageKey: 'imageEdit.regionUnavailable' });
    });

    it('user retries after the recorded attachment identity changed then does not edit a different image with the same origin', async () => {
        const replacement = attachment('replacement', '/cache/attachments/images/bbb/replacement', {
            originPath: 'generated:shared',
            attachmentId: 8,
            hash: '8'.repeat(64),
            regionStrokes: [{ size: 0.1, points: [{ x: 0.25, y: 0.25 }] }],
        });
        system.files.set(replacement.path, pngHeader(100, 100));

        const result = await retryImageSettings(
            imageMessage([replacement], {
                region: {
                    attachmentOriginPath: 'generated:shared',
                    attachmentRecordId: 7,
                    attachmentHash: '7'.repeat(64),
                    width: 100,
                    height: 100,
                },
            })
        );

        expect(result).toEqual({ ok: false, messageKey: 'imageEdit.regionUnavailable' });
    });

    it('user retries an imported masked edit after attachment record ids changed then restores the edit by its content hash', async () => {
        const { canvasSpy } = createCanvasStub();
        try {
            const imported = attachment('imported', '/cache/attachments/images/imported', {
                attachmentId: 42,
                hash: '9'.repeat(64),
                regionStrokes: [{ size: 0.1, points: [{ x: 0.25, y: 0.25 }] }],
            });
            system.files.set(imported.path, pngHeader(320, 240));

            const result = await retryImageSettings(
                imageMessage([imported], {
                    region: {
                        attachmentOriginPath: imported.originPath,
                        attachmentIndex: 0,
                        attachmentRecordId: 4,
                        attachmentHash: imported.hash,
                        width: 320,
                        height: 240,
                    },
                })
            );

            expect(result).toMatchObject({
                ok: true,
                image: {
                    region: {
                        attachmentId: 'imported',
                        width: 320,
                        height: 240,
                    },
                },
            });
        } finally {
            canvasSpy.mockRestore();
        }
    });
});
