// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { APICallError, uploadFile } from 'ai';

import { getProviderAttachmentCapabilities } from '../catalog/capabilities';
import type { ModelsHost } from '../contracts/host';
import type { AiContentPart, MediaTransportDecision } from '../contracts/message';
import type { ProviderDriver } from '../contracts/model';
import type { ProviderApiTargets, ProviderAttachmentFileRefStrategy } from '../contracts/model';

type AttachmentCarrierPart = Extract<AiContentPart, { type: 'image' | 'file' }>;

export interface ProviderAttachmentRequestContext {
    driver: ProviderDriver;
    signal: AbortSignal;
    modelId: string;
    apiTargets: ProviderApiTargets;
    apiKey?: string;
    customHeaders: Record<string, string>;
    fetch: typeof fetch;
    host: ModelsHost;
    uploadState: ProviderUploadState;
}

export interface ProviderAttachmentRemoteRef {
    strategy: Exclude<ProviderAttachmentFileRefStrategy, 'none'>;
    value: string;
}

interface UploadedAttachmentRemoteRef {
    remoteRef: string;
    expiresAt: string | null;
}

class AttachmentRemoteRefUploadError extends Error {
    constructor(
        message: string,
        readonly statusCode?: number
    ) {
        super(message);
        this.name = 'AttachmentRemoteRefUploadError';
    }
}

export interface ProviderUploadState {
    disabled: boolean;
    loggedDisabled: boolean;
    loggedFallback: boolean;
}

export function createProviderUploadState(): ProviderUploadState {
    return { disabled: false, loggedDisabled: false, loggedFallback: false };
}

function isAttachmentRemoteRefExpired(expiresAt: string | null | undefined): boolean {
    if (!expiresAt) {
        return false;
    }

    const timestamp = Date.parse(expiresAt);
    return Number.isFinite(timestamp) && timestamp <= Date.now();
}

function shouldPermanentlyDisableProviderFileRefUpload(error: unknown): boolean {
    if (error instanceof AttachmentRemoteRefUploadError || APICallError.isInstance(error)) {
        return [400, 401, 403, 404, 405, 415, 422, 501].includes(error.statusCode ?? 0);
    }

    const message =
        error instanceof Error ? error.message.toLowerCase() : String(error ?? '').toLowerCase();

    return (
        message.includes('forbidden') ||
        message.includes('unauthorized') ||
        message.includes('not allowed') ||
        message.includes('not supported') ||
        message.includes('unsupported') ||
        message.includes('not implemented')
    );
}

function logProviderFileRefFallback(
    context: ProviderAttachmentRequestContext,
    error: unknown,
    disabled: boolean
): void {
    const logKey = disabled ? 'loggedDisabled' : 'loggedFallback';
    if (context.uploadState[logKey]) {
        return;
    }

    context.uploadState[logKey] = true;
    context.host.diagnostics?.({
        kind: 'upload-fallback',
        driver: context.driver,
        statusCode:
            error instanceof AttachmentRemoteRefUploadError || APICallError.isInstance(error)
                ? (error.statusCode ?? null)
                : null,
        disabled,
    });
}

async function uploadOpenAiAttachment(
    part: AttachmentCarrierPart,
    context: ProviderAttachmentRequestContext
): Promise<UploadedAttachmentRemoteRef> {
    const data = part.type === 'image' ? part.data : part.base64Data;
    const text = part.type === 'file' ? part.textContent : undefined;
    if (!data && text === undefined)
        throw new Error(`Attachment part has no uploadable payload: ${part.name}`);
    const result = await uploadFile({
        api: createOpenAI({
            apiKey: context.apiKey || '',
            baseURL: context.apiTargets.sdkBaseUrl,
            headers: context.customHeaders,
            fetch: context.fetch,
        }),
        data: data || { type: 'text', text: text! },
        mediaType: part.mimeType,
        filename: part.name,
        abortSignal: context.signal,
        providerOptions: { openai: { purpose: 'user_data' } },
    });
    const remoteRef = result.providerReference.openai;
    if (!remoteRef) {
        throw new AttachmentRemoteRefUploadError('OpenAI file upload returned no file id');
    }
    return {
        remoteRef,
        expiresAt: result.expiresAt?.toISOString() ?? null,
    };
}

async function uploadGoogleAttachment(
    part: AttachmentCarrierPart,
    context: ProviderAttachmentRequestContext
): Promise<UploadedAttachmentRemoteRef> {
    const data = part.type === 'image' ? part.data : part.base64Data;
    const text = part.type === 'file' ? part.textContent : undefined;
    if (!data && text === undefined)
        throw new Error(`Attachment part has no uploadable payload: ${part.name}`);
    const result = await uploadFile({
        api: createGoogleGenerativeAI({
            apiKey: context.apiKey || '',
            baseURL: context.apiTargets.sdkBaseUrl,
            headers: context.customHeaders,
            fetch: async (input, init) => {
                const response = await context.fetch(input, init);
                // Google Files init/finalize omit structured status in their SDK errors.
                if (!response.ok) {
                    try {
                        await response.body?.cancel();
                    } catch {
                        // Cleanup must not hide the provider's HTTP failure.
                    }
                    throw new AttachmentRemoteRefUploadError(
                        'Google file upload failed',
                        response.status
                    );
                }
                return response;
            },
        }),
        data: data || { type: 'text', text: text! },
        mediaType: part.mimeType,
        abortSignal: context.signal,
        providerOptions: {
            google: { displayName: part.name, pollIntervalMs: 2000, pollTimeoutMs: 60_000 },
        },
    });
    const remoteRef = result.providerReference.google;
    const metadata = result.providerMetadata?.google;
    if (!remoteRef || !metadata?.name || (metadata.state && metadata.state !== 'ACTIVE'))
        throw new AttachmentRemoteRefUploadError('Google file upload returned no active file');
    return {
        remoteRef,
        expiresAt: typeof metadata.expirationTime === 'string' ? metadata.expirationTime : null,
    };
}

async function uploadAttachmentRemoteRef(
    part: AttachmentCarrierPart,
    context: ProviderAttachmentRequestContext
): Promise<UploadedAttachmentRemoteRef | null> {
    switch (context.driver) {
        case 'openai':
            return uploadOpenAiAttachment(part, context);
        case 'google':
            return uploadGoogleAttachment(part, context);
        default:
            return null;
    }
}

async function findReusableAttachmentRemoteRef(
    part: AttachmentCarrierPart,
    context: ProviderAttachmentRequestContext
): Promise<ProviderAttachmentRemoteRef | null> {
    const capabilities = getProviderAttachmentCapabilities(context.driver);
    if (
        !capabilities.supportsProviderFileRef ||
        capabilities.fileRefStrategy === 'none' ||
        !part.resourceKey
    ) {
        return null;
    }

    context.signal.throwIfAborted();
    const existing = await context.host.remoteRefs.read(part.resourceKey);
    context.signal.throwIfAborted();
    if (!existing || isAttachmentRemoteRefExpired(existing.expiresAt)) {
        return null;
    }

    await context.host.remoteRefs.touch(part.resourceKey).catch(() => {
        context.host.diagnostics?.({ kind: 'remote-ref-touch-failed', driver: context.driver });
    });

    return {
        strategy: capabilities.fileRefStrategy,
        value: existing.ref,
    };
}

export async function resolveProviderAttachmentRemoteRef(
    part: AttachmentCarrierPart,
    decision: MediaTransportDecision,
    context: ProviderAttachmentRequestContext
): Promise<ProviderAttachmentRemoteRef | null> {
    const capabilities = getProviderAttachmentCapabilities(context.driver);
    if (!decision.canReuseRemoteRef && !decision.shouldUpload) {
        return null;
    }

    const reusableRemoteRef = decision.canReuseRemoteRef
        ? await findReusableAttachmentRemoteRef(part, context)
        : null;
    if (reusableRemoteRef) {
        return reusableRemoteRef;
    }

    if (context.uploadState.disabled) {
        return null;
    }

    if (
        !decision.shouldUpload ||
        !capabilities.supportsProviderFileRef ||
        capabilities.fileRefStrategy === 'none' ||
        !part.resourceKey
    ) {
        return null;
    }

    let uploaded: UploadedAttachmentRemoteRef | null;
    try {
        uploaded = await uploadAttachmentRemoteRef(part, context);
    } catch (error) {
        context.signal.throwIfAborted();
        const shouldDisable = shouldPermanentlyDisableProviderFileRefUpload(error);
        if (shouldDisable) {
            context.uploadState.disabled = true;
        }
        logProviderFileRefFallback(context, error, shouldDisable);
        return null;
    }

    if (!uploaded) {
        return null;
    }

    context.signal.throwIfAborted();
    await context.host.remoteRefs.write(part.resourceKey, {
        ref: uploaded.remoteRef,
        mimeType: part.mimeType,
        expiresAt: uploaded.expiresAt,
    });

    return {
        strategy: capabilities.fileRefStrategy,
        value: uploaded.remoteRef,
    };
}
