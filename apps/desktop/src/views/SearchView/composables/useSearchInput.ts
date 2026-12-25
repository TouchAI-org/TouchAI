/**
 * SearchView 输入层。
 * 统一承载草稿与附件输入编排，保持输入业务收敛。
 */
import { getCurrentScope, onScopeDispose, type Ref, ref, watch } from 'vue';

import type { ClipboardPayload } from '@/app/api/attachments/drafts';
import { useClipboardDraftApi } from '@/app/api/attachments/drafts';
import {
    attachmentPreviewUrl,
    type AttachmentSupportStatus,
    type Index,
    isAttachmentSupported,
} from '@/app/api/attachments/presentation';
import { log } from '@/app/api/diagnostics';
import type { QuickShortcutItem } from '@/app/api/search/queries';
import { resolvePastedPathAttachment } from '@/app/api/search/references';
import { useStorageApi } from '@/app/api/settings/storage';
import { t } from '@/i18n';
import { isImagePath } from '@/utils/path';

import type { SearchModelCapabilities, SearchModelOverride } from '../types';
import {
    applyClipboardPayloadToDraft,
    clipboardPayloadHasAttachmentFragments,
    trimClipboardPayloadTextBoundary,
} from '../utils/clipboardDraft';

interface UseSearchAttachmentsOptions {
    attachments?: Ref<Index[]>;
    retainedAttachmentPaths?: () => string[];
}

interface UseSearchDraftControllerOptions {
    queryText: Ref<string>;
    attachments: Ref<Index[]>;
    modelOverride: Ref<SearchModelOverride>;
    clearAttachments: () => void;
    clearEditor?: () => void;
    createAttachmentFromClipboardPath: (type: 'image' | 'file', path: string) => Promise<Index>;
}

interface ImportClipboardPayloadOptions {
    trimTextBoundary?: boolean;
}

/** A draft must keep retrying while a backup/import/cleanup temporarily owns storage. */
const PROTECTION_RETRY_MS = 1500;

/**
 * 搜索页附件输入层。
 * 负责维护附件列表、模型能力对应的支持状态，以及剪贴板导入。
 */
export function useSearchAttachments(options: UseSearchAttachmentsOptions = {}) {
    const { createAttachment } = useClipboardDraftApi();
    const { acquireActivity: acquireStorageActivity } = useStorageApi();
    const attachments = options.attachments ?? ref<Index[]>([]);
    const protectionPaths = () => {
        const paths = new Set<string>();
        for (const attachment of attachments.value) {
            if (attachment.path) paths.add(attachment.path);
            if (attachment.originPath) paths.add(attachment.originPath);
        }
        for (const path of options.retainedAttachmentPaths?.() ?? []) {
            if (path) paths.add(path);
        }
        return [...paths].sort();
    };
    if (getCurrentScope()) {
        let generation = 0;
        let disposed = false;
        let release: (() => Promise<void>) | null = null;
        let retryTimer: ReturnType<typeof setTimeout> | null = null;
        const clearRetry = () => {
            if (retryTimer !== null) {
                clearTimeout(retryTimer);
                retryTimer = null;
            }
        };
        const releaseLease = (lease: (() => Promise<void>) | null) => {
            void lease?.().catch((error) =>
                log.error('[SearchDraft] Storage protection release failed', error)
            );
        };
        const acquire = (
            current: number,
            paths: string[],
            previous: (() => Promise<void>) | null
        ): void => {
            void acquireStorageActivity(paths)
                .then(async (lease) => {
                    if (disposed || current !== generation) {
                        await lease();
                        return;
                    }
                    release = lease;
                    releaseLease(previous);
                })
                .catch((error) => {
                    log.error('[SearchDraft] Storage protection unavailable', error);
                    if (disposed || current !== generation) return;
                    release = previous;
                    retryTimer = setTimeout(() => {
                        retryTimer = null;
                        if (!disposed && current === generation) {
                            const retained = release;
                            release = null;
                            acquire(current, paths, retained);
                        }
                    }, PROTECTION_RETRY_MS);
                });
        };
        const stop = watch(
            () => {
                const paths = protectionPaths();
                return paths.length ? JSON.stringify(paths) : '';
            },
            (key) => {
                const current = ++generation;
                clearRetry();
                const previous = release;
                release = null;
                if (!key) {
                    releaseLease(previous);
                    return;
                }
                acquire(current, JSON.parse(key) as string[], previous);
            },
            // Snapshot and visible attachments change together during history navigation.
            { immediate: true, flush: 'post' }
        );
        onScopeDispose(() => {
            disposed = true;
            generation++;
            stop();
            clearRetry();
            releaseLease(release);
            release = null;
        });
    }
    const modelCapabilities = ref<SearchModelCapabilities>({
        supportsImages: false,
        supportsFiles: false,
    });

    function getAttachmentSupportStatus(attachment: Index): AttachmentSupportStatus {
        if (attachment.type === 'image' && !modelCapabilities.value.supportsImages) {
            return 'unsupported-image';
        }
        if (attachment.type === 'file' && !modelCapabilities.value.supportsFiles) {
            return 'unsupported-file';
        }
        return 'supported';
    }

    function syncAttachmentSupport() {
        attachments.value.forEach((attachment) => {
            attachment.supportStatus = getAttachmentSupportStatus(attachment);
        });
    }

    function handleModelChange(capabilities: SearchModelCapabilities) {
        modelCapabilities.value = capabilities;
        syncAttachmentSupport();
    }

    function removeAttachment(id: string) {
        const index = attachments.value.findIndex((attachment) => attachment.id === id);
        if (index === -1) {
            return false;
        }

        attachments.value.splice(index, 1);
        return true;
    }

    function clearAttachments() {
        attachments.value = [];
    }

    function restoreAttachment(attachment: Index) {
        if (attachments.value.some((current) => current.id === attachment.id)) return;
        attachment.supportStatus = getAttachmentSupportStatus(attachment);
        attachments.value.push(attachment);
    }

    function getSupportedAttachments() {
        return attachments.value.filter(isAttachmentSupported);
    }

    function getUnsupportedAttachmentMessageFor(candidate: Index[]) {
        const unsupported = candidate.filter((attachment) => !isAttachmentSupported(attachment));
        if (unsupported.length === 0) {
            return null;
        }

        const hasUnsupportedImage = unsupported.some(
            (attachment) => attachment.supportStatus === 'unsupported-image'
        );
        const hasUnsupportedFile = unsupported.some(
            (attachment) => attachment.supportStatus === 'unsupported-file'
        );

        if (hasUnsupportedImage && hasUnsupportedFile) {
            return t('conversation.attachment.unsupportedImageAndFile');
        }
        if (hasUnsupportedImage) {
            return t('conversation.attachment.unsupportedImage');
        }
        return t('conversation.attachment.unsupportedFile');
    }

    function getUnsupportedAttachmentMessage() {
        return getUnsupportedAttachmentMessageFor(attachments.value);
    }

    async function createNormalizedAttachment(type: 'image' | 'file', path: string) {
        const attachment = await createAttachment(type, path);
        attachment.supportStatus = getAttachmentSupportStatus(attachment);
        return attachment;
    }

    function createAttachmentFromSearchResult(item: QuickShortcutItem): Index {
        // Search already supplies draft metadata. File I/O belongs to submission,
        // so completing a reference never waits for another native icon request.
        const isFolder = item.source === 'folder';
        const type = item.source === 'file' && isImagePath(item.path) ? 'image' : 'file';
        const attachment: Index = {
            id: crypto.randomUUID(),
            type,
            path: item.path,
            originPath: item.path,
            name: item.name,
            mimeType: isFolder ? 'application/x-directory' : undefined,
            preview: type === 'image' ? attachmentPreviewUrl(item.path) : undefined,
        };
        attachment.supportStatus = getAttachmentSupportStatus(attachment);
        return attachment;
    }

    return {
        attachments,
        modelCapabilities,
        handleModelChange,
        syncAttachmentSupport,
        createAttachmentFromClipboardPath: createNormalizedAttachment,
        createAttachmentFromSearchResult,
        removeAttachment,
        restoreAttachment,
        clearAttachments,
        getSupportedAttachments,
        getUnsupportedAttachmentMessage,
        getUnsupportedAttachmentMessageFor,
    };
}

/**
 * 搜索页草稿控制器。
 * 负责统一维护搜索词草稿，并在清理时同步收敛附件。
 */
export function useSearchDraftController(options: UseSearchDraftControllerOptions) {
    const clipboardService = useClipboardDraftApi();
    const {
        queryText,
        attachments,
        modelOverride,
        clearAttachments,
        createAttachmentFromClipboardPath,
        clearEditor,
    } = options;

    function clearDraft(options?: { preserveModelTag?: boolean }) {
        queryText.value = '';
        clearAttachments();
        clearEditor?.();
        if (!options?.preserveModelTag) {
            modelOverride.value = {
                modelId: null,
                providerId: null,
            };
        }
    }

    async function importClipboardPayload(
        payload: ClipboardPayload,
        options: ImportClipboardPayloadOptions = {}
    ) {
        const pastedFilePath = await resolvePayloadFilePath(payload, options);
        if (pastedFilePath) {
            const attachment = await createAttachmentFromClipboardPath(
                pastedFilePath.type,
                pastedFilePath.path
            );
            attachments.value.push(attachment);
            return;
        }

        await applyClipboardPayloadToDraft(
            payload,
            {
                queryText,
                attachments,
                appendText: (current, next) =>
                    [current, next].filter(Boolean).join(current ? '\n' : ''),
                createAttachment: createAttachmentFromClipboardPath,
            },
            options
        );
    }

    async function resolvePayloadFilePath(
        payload: ClipboardPayload,
        options: ImportClipboardPayloadOptions
    ) {
        if (
            clipboardPayloadHasAttachmentFragments(payload) ||
            payload.imagePaths?.length ||
            payload.filePaths?.length ||
            !payload.text?.trim()
        ) {
            return null;
        }

        const text = options.trimTextBoundary
            ? trimClipboardPayloadTextBoundary(payload).text
            : payload.text;
        return text ? resolvePastedPathAttachment(text) : null;
    }

    async function handlePaste() {
        const payload = await clipboardService.readExplicitPastePayload();
        if (!payload) {
            return;
        }

        await importClipboardPayload(payload, { trimTextBoundary: true });
    }

    return {
        clearDraft,
        handlePaste,
        importClipboardPayload,
    };
}
