import {
    AiError,
    AiErrorCode,
    type JsonObject,
    type ModelAssetReference,
    type ModelMedia,
} from '@touchai/models/contracts';

import type { PrivacySettingsApi } from '@/app/api/privacy';
import {
    createAssistantContinuationStore,
    publishOriginalImage,
    readBoundedPreviewImage,
    readOriginalImage,
    resolveOriginalImagePath,
} from '@/modules/attachments';
import type { ConnectionProfile } from '@/modules/models';
import { sha256Text } from '@/utils/hash';

async function continuationKey(
    asset: ModelAssetReference,
    profile: ConnectionProfile,
    model: string
) {
    const match = /^([1-9]\d*):([0-9a-f]{64})$/.exec(asset.key);
    if (!match || !profile.providerId || profile.driver !== 'google')
        throw new AiError(AiErrorCode.UNSUPPORTED_INPUT);
    // The import path remaps both numeric foreign keys. Keep the lookup scope portable.
    const occurrence = await sha256Text(
        JSON.stringify([
            profile.driver,
            profile.apiEndpoint,
            profile.config,
            model,
            asset.name,
            match[2],
        ])
    );
    return {
        attachmentId: Number(match[1]),
        providerId: profile.providerId,
        transportKind: `google-assistant-image:${occurrence}`,
    };
}
export async function assistantProviderOptions(
    asset: ModelAssetReference,
    profile: ConnectionProfile,
    model: string
): Promise<Record<string, JsonObject> | undefined> {
    // Non-Google providers receive the image through the following user turn instead.
    // A Google continuation signature must not be required to switch models.
    if (profile.driver !== 'google') return undefined;
    const key = await continuationKey(asset, profile, model);
    const signature = await createAssistantContinuationStore().read(key);
    if (signature === undefined || signature.length > 65536)
        throw new AiError(AiErrorCode.UNSUPPORTED_INPUT);
    return signature ? { google: { thoughtSignature: signature } } : undefined;
}
export async function publishAssistantImage(
    media: ModelMedia,
    profile: ConnectionProfile,
    model: string,
    signal: AbortSignal
) {
    const signature = media.providerOptions?.google?.thoughtSignature;
    if (signature !== undefined && (typeof signature !== 'string' || signature.length > 65536))
        throw new AiError(AiErrorCode.INVALID_RESPONSE);
    const asset = await publishOriginalImage(media, signal);
    if (profile.driver === 'google') {
        const key = await continuationKey(asset, profile, model);
        signal.throwIfAborted();
        await createAssistantContinuationStore().write(key, asset.mediaType, signature ?? '');
    }
    signal.throwIfAborted();
    return asset;
}
function createImageAuthorizer(
    privacy: Pick<PrivacySettingsApi, 'initialize' | 'getPrivacyFilterSettings'>,
    signal: AbortSignal
) {
    return () => {
        signal.throwIfAborted();
        if (privacy.getPrivacyFilterSettings().enabled)
            throw new AiError(AiErrorCode.UNSUPPORTED_INPUT);
    };
}
export function createAssistantImageResolver(
    privacy: Pick<PrivacySettingsApi, 'initialize' | 'getPrivacyFilterSettings'>
) {
    return async (
        profile: ConnectionProfile,
        asset: ModelAssetReference,
        context: { model: string; signal: AbortSignal }
    ) => {
        await privacy.initialize();
        const authorize = createImageAuthorizer(privacy, context.signal);
        authorize();
        const google = profile.driver === 'google';
        if (google) {
            await assistantProviderOptions(asset, profile, context.model);
        }
        const data = google
            ? await readOriginalImage(asset, context.signal)
            : await readBoundedPreviewImage(asset, context.signal);
        authorize();
        return {
            data,
            mediaType: google ? asset.mediaType : 'image/png',
        };
    };
}
export function createAssistantImagePathResolver(
    privacy: Pick<PrivacySettingsApi, 'initialize' | 'getPrivacyFilterSettings'>
) {
    return async (
        _profile: ConnectionProfile,
        asset: ModelAssetReference,
        context: { signal: AbortSignal }
    ) => {
        await privacy.initialize();
        const authorize = createImageAuthorizer(privacy, context.signal);
        authorize();
        const path = await resolveOriginalImagePath(asset, context.signal);
        authorize();
        return path;
    };
}
