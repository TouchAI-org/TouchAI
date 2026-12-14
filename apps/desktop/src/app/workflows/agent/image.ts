import { isImageSizeAllowed } from '@touchai/models/catalog';
import type { AiRequestOptions, AiStreamChunk } from '@touchai/models/contracts';
import {
    AiError,
    AiErrorCode,
    emptyAiUsage,
    requireModelOperation,
} from '@touchai/models/contracts';

import { findModelConfigurationError } from '@/adapters/models/errors';
import type { PrivacyApi } from '@/app/api/privacy';
import type { StartSessionTaskOptions } from '@/modules/agent/contracts';
import { readImageReference, validateRegionMask } from '@/modules/attachments';
import { awaitAbortable } from '@/utils/abort';

import type { TaskModelLease } from './modelBindings';
import { createOperationPrivacy } from './operationPrivacy';

export async function* streamImageModel(
    request: AiRequestOptions,
    lease: TaskModelLease,
    taskSignal: AbortSignal,
    privacy?: PrivacyApi,
    onStage?: (stage: 'queued' | 'generating') => void,
    input?: Pick<StartSessionTaskOptions, 'prompt' | 'image' | 'attachments'>
): AsyncGenerator<AiStreamChunk> {
    const signal = request.signal ?? taskSignal;
    signal.throwIfAborted();
    const content = [...request.messages]
        .reverse()
        .find((message) => message.role === 'user')?.content;
    if (
        content === undefined ||
        (Array.isArray(content) && content.some((part) => part.type !== 'text'))
    )
        throw new AiError(AiErrorCode.UNSUPPORTED_INPUT);
    const prompt =
        input?.prompt ??
        (typeof content === 'string'
            ? content
            : content.map((part) => (part.type === 'text' ? part.text : '')).join('\n'));
    if (!prompt.trim()) throw new AiError(AiErrorCode.UNSUPPORTED_INPUT);
    onStage?.('queued');
    const settings = input?.image;
    const controls = lease.model.capabilities.imageControls;
    const attachments = input?.attachments ?? [];
    const { region, size, quality, count = 1 } = settings ?? {};
    const regionAttachment = region
        ? attachments.find((attachment) => attachment.id === region.attachmentId)
        : undefined;
    if (
        (attachments.length && !controls?.edit) ||
        attachments.length > 4 ||
        (region && (!controls?.mask || !regionAttachment)) ||
        !Number.isInteger(count) ||
        count < 1 ||
        count > (controls?.maxCount ?? 1) ||
        (size && (!controls?.size || !isImageSizeAllowed(size, controls))) ||
        (quality && (!controls?.quality || !['low', 'medium', 'high'].includes(quality)))
    )
        throw new AiError(AiErrorCode.UNSUPPORTED_INPUT);
    // The masked image leads the list, because a provider applies one mask to the
    // primary input image.
    const ordered = regionAttachment
        ? [regionAttachment, ...attachments.filter((attachment) => attachment !== regionAttachment)]
        : attachments;
    const images: Uint8Array[] = [];
    for (const attachment of ordered) {
        const data = await readImageReference(attachment, signal);
        if (attachment === regionAttachment) validateRegionMask(region!.mask, data);
        images.push(data);
    }
    const payload = {
        prompt,
        ...(images.length ? { images } : {}),
        ...(region ? { mask: region.mask } : {}),
        ...(size ? { size } : {}),
        count,
    };
    const guard = privacy
        ? await createOperationPrivacy(privacy)(payload, signal, {
              purpose: 'image',
              apiEndpoint: lease.model.connection.apiEndpoint,
              model: lease.model.summary.modelId,
          })
        : undefined;
    const requestSignal = guard?.signal ?? signal;
    const check = async () => {
        requestSignal.throwIfAborted();
        guard?.authorize();
        if (!(await lease.connection.isCurrent?.())) throw new AiError(AiErrorCode.INVALID_CONFIG);
        requestSignal.throwIfAborted();
    };
    try {
        await check();
        onStage?.('generating');
        const result = await awaitAbortable(
            () =>
                requireModelOperation(
                    lease.connection.provider,
                    'image'
                )({
                    model: lease.model.summary.modelId,
                    ...payload,
                    ...(quality ? { providerOptions: { openai: { quality } } } : {}),
                    signal: requestSignal,
                }),
            requestSignal
        );
        for (const media of result.images) {
            await check();
            yield { content: '', done: false, media };
        }
        await check();
        yield {
            content: '',
            done: true,
            finishReason: 'stop',
            usage: {
                ...emptyAiUsage(),
                inputTokens: result.usage.inputTokens ?? 0,
                outputTokens: result.usage.outputTokens ?? 0,
                servedModel: result.servedModel,
            },
            usageReported:
                result.usage.inputTokens !== undefined || result.usage.outputTokens !== undefined,
        };
    } catch (error) {
        const configuration = findModelConfigurationError(error);
        if (configuration)
            throw new AiError(
                AiErrorCode.INVALID_CONFIG,
                { reason: configuration.code },
                undefined,
                { cause: error }
            );
        throw error;
    } finally {
        guard?.dispose();
    }
}
