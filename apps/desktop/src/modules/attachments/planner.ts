/*
 * Copyright (c) 2026. Qian Cheng. Licensed under GPL v3
 */

import { getProviderAttachmentCapabilities } from '@touchai/models/catalog';
import type { ProviderDriver } from '@touchai/models/contracts';

import type { AttachmentDerivedKind, AttachmentTransportDecision } from './contracts';
import { MAX_INLINE_PDF_BYTES } from './limits';

export function buildAttachmentTransportDecision(options: {
    kind: AttachmentDerivedKind;
    size?: number;
    providerDriver: ProviderDriver;
    messageContext?: 'user' | 'tool-result';
}): AttachmentTransportDecision {
    const { kind, size, providerDriver, messageContext = 'user' } = options;
    const capabilities = getProviderAttachmentCapabilities(providerDriver);

    const resolveMessagePositionMode = (
        shouldHoistMedia: boolean
    ): AttachmentTransportDecision['messagePositionMode'] =>
        shouldHoistMedia &&
        messageContext === 'tool-result' &&
        !capabilities.supportsMediaInToolResults
            ? 'synthetic-user-hoist'
            : 'inline';

    if (kind === 'image') {
        // 当前 AI SDK + OpenAI chat 仅能把 `file-...` 识别成文档 file_id，
        // 图片字符串会被当成 base64 数据而不是远端引用，因此这里必须禁用。
        const supportsImageRemoteRef =
            capabilities.supportsProviderFileRef &&
            capabilities.fileRefStrategy !== 'openai-file-id';
        const shouldPreferFileRef =
            supportsImageRemoteRef &&
            typeof size === 'number' &&
            size > capabilities.maxInlineRequestBytes;
        return {
            kind,
            transportMode: shouldPreferFileRef ? 'provider-file-ref' : 'inline-image',
            reason: shouldPreferFileRef ? 'image-too-large-for-inline' : 'inline-image-default',
            shouldUpload: shouldPreferFileRef,
            canReuseRemoteRef: supportsImageRemoteRef,
            messagePositionMode: resolveMessagePositionMode(capabilities.supportsImageInput),
        };
    }

    if (kind === 'pdf') {
        if (typeof size === 'number' && size > MAX_INLINE_PDF_BYTES) {
            return {
                kind,
                transportMode: 'inline-text',
                reason: 'pdf-too-large-inline-path',
                shouldUpload: false,
                canReuseRemoteRef: false,
                messagePositionMode: 'inline',
            };
        }

        const shouldUseFileRef =
            capabilities.supportsProviderFileRef && capabilities.prefersFileRefForPdf;
        const canUseNativePdfInput =
            capabilities.supportsDocumentInput || capabilities.supportsProviderFileRef;
        return {
            kind,
            transportMode: shouldUseFileRef ? 'provider-file-ref' : 'inline-base64',
            reason: shouldUseFileRef ? 'pdf-prefers-provider-file-ref' : 'pdf-inline-fallback',
            shouldUpload: shouldUseFileRef,
            canReuseRemoteRef: capabilities.supportsProviderFileRef,
            messagePositionMode: resolveMessagePositionMode(canUseNativePdfInput),
        };
    }

    if (kind === 'text' || kind === 'code' || kind === 'structured-text' || kind === 'directory') {
        return {
            kind,
            transportMode: 'inline-text',
            reason: 'text-like-inline-default',
            shouldUpload: false,
            canReuseRemoteRef: false,
            messagePositionMode: 'inline',
        };
    }

    return {
        kind,
        transportMode: 'inline-text',
        reason: 'binary-path-reference',
        shouldUpload: false,
        canReuseRemoteRef: false,
        messagePositionMode: 'inline',
    };
}
