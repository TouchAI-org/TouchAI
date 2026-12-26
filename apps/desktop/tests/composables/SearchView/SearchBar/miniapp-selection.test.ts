import { mountComposable } from '@tests/utils/composables';
import { afterEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';

import { useDragging } from '@/views/SearchView/components/SearchBar/composables/useDragging';
import { useModelSelection } from '@/views/SearchView/components/SearchBar/composables/useModelSelection';
import { useSearchInput } from '@/views/SearchView/components/SearchBar/composables/useSearchLogic';
import { ATTACHMENT_TAG_NODE } from '@/views/SearchView/components/SearchBar/tags/attachment';
import { MODEL_TAG_NODE } from '@/views/SearchView/components/SearchBar/tags/model';

afterEach(() => {
    vi.unstubAllGlobals();
});
it('user given text and file tags when activating a Miniapp then shares only the explicit selection without native paths', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const host = document.createElement('div');
    const mounted = await mountComposable(() =>
        useSearchInput(
            {
                searchBarContainerRef: ref(host),
                editorHostRef: ref(host),
                queryText: ref(''),
                attachments: ref([
                    {
                        id: 'selected',
                        name: 'report.txt',
                        type: 'file',
                        path: 'C:/private/report.txt',
                        originPath: 'C:/private/report.txt',
                        supportStatus: 'supported',
                    },
                    {
                        id: 'other',
                        name: 'private.png',
                        type: 'image',
                        path: 'C:/private/private.png',
                        originPath: 'C:/private/private.png',
                        supportStatus: 'supported',
                    },
                ]),
                modelOverride: ref({ modelId: null, providerId: null }),
                emitQueryText: vi.fn(),
                emitModelChange: vi.fn(),
                emitModelOverrideChange: vi.fn(),
                emitRemoveAttachmentRequest: vi.fn(),
                emitDragStart: vi.fn(),
                emitDragEnd: vi.fn(),
                startDragging: async () => {},
            },
            {
                createDragging: useDragging,
                createModelSelection: (options) =>
                    useModelSelection(options, {
                        findModels: async () => [],
                        getActiveModel: async () => null,
                        findModelByOverride: async () => null,
                    }),
            }
        )
    );
    try {
        mounted.result.initEditor();
        const ed = mounted.result.editor.value!;
        ed.commands.setContent({
            type: 'doc',
            content: [
                {
                    type: 'paragraph',
                    content: [
                        {
                            type: MODEL_TAG_NODE,
                            attrs: {
                                modelId: 'secret-model',
                                modelName: 'Private model',
                                providerId: 1,
                            },
                        },
                        { type: 'text', text: 'chosen' },
                        {
                            type: ATTACHMENT_TAG_NODE,
                            attrs: {
                                attachmentId: 'selected',
                                fileName: 'report.txt',
                                fileType: 'file',
                            },
                        },
                        { type: 'text', text: 'other' },
                        {
                            type: ATTACHMENT_TAG_NODE,
                            attrs: {
                                attachmentId: 'other',
                                fileName: 'private.png',
                                fileType: 'image',
                            },
                        },
                    ],
                },
            ],
        });
        ed.commands.setTextSelection({ from: 1, to: 9 });
        expect(mounted.result.captureSearchActivationInput()).toEqual({
            text: 'chosen',
            files: [{ id: 'selected', name: 'report.txt', kind: 'file' }],
        });
        ed.commands.setTextSelection(3);
        expect(mounted.result.captureSearchActivationInput()).toEqual({ files: [] });
    } finally {
        mounted.result.destroyEditor();
        mounted.unmount();
    }
});
