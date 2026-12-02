import type { AiContentPart, ModelMedia } from '@touchai/models/contracts';

import { snapshotValue } from '../checkpoints/snapshot';
import type { AgentPreparedTurn, AgentScope, OutputPart } from '../contracts/agent';
import { AgentError } from '../contracts/agent';
import { throwIfCancelled } from './retry';
import { awaitWithCancellation } from './stream';

export function replayParts(parts: readonly OutputPart[]): AiContentPart[] {
    return parts.map((part) => ({
        ...(part.type === 'media'
            ? { type: 'asset' as const, asset: part.asset }
            : { type: part.type, text: part.content }),
        ...(part.providerOptions ? { providerOptions: part.providerOptions } : {}),
    }));
}

export async function publishMedia(
    media: ModelMedia,
    binding: AgentPreparedTurn,
    scope: AgentScope
): Promise<Extract<OutputPart, { type: 'media' }>> {
    if (!binding.media) throw new AgentError('UNSUPPORTED_OUTPUT');
    if (!media.id || !media.mediaType.startsWith('image/') || !media.data.byteLength)
        throw new AgentError('UNSUPPORTED_OUTPUT');
    try {
        const asset = await awaitWithCancellation(
            () => binding.media!.publish(media, scope),
            scope.signal
        );
        throwIfCancelled(scope.signal);
        if (
            !asset.key ||
            !asset.name ||
            asset.mediaType !== media.mediaType ||
            asset.size !== media.data.byteLength
        )
            throw new Error('Invalid published asset reference');
        return {
            type: 'media',
            id: media.id,
            asset: snapshotValue({
                key: asset.key,
                name: asset.name,
                mediaType: asset.mediaType,
                size: asset.size,
            }),
            ...(media.providerOptions
                ? { providerOptions: snapshotValue(media.providerOptions) }
                : {}),
        };
    } catch (cause) {
        throwIfCancelled(scope.signal);
        throw new AgentError('MEDIA_PUBLICATION_FAILED', false, { cause });
    }
}
