// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import {
    type FilePart,
    type ImagePart,
    jsonSchema,
    type ModelMessage,
    type TextPart,
    tool,
    type ToolCallPart,
    type ToolContent,
    type ToolSet,
    type UserContent,
} from 'ai';

import { getProviderAttachmentCapabilities } from '../catalog/capabilities';
import { AiError, AiErrorCode } from '../contracts/errors';
import type {
    AiContentPart,
    AiMessage,
    JsonObject,
    MediaTransportObservation,
} from '../contracts/message';
import type { AiToolDefinition } from '../contracts/message';
import type { ProviderDriver } from '../contracts/model';
import type {
    ProviderAttachmentRemoteRef,
    ProviderAttachmentRequestContext,
} from '../providers/attachments';
import { resolveProviderAttachmentRemoteRef } from '../providers/attachments';
import {
    type AttachmentDeliveryPlan,
    type AttachmentDeliveryPlanEntry,
    getAttachmentDeliveryPlanEntry,
    planAttachmentDeliveryForMessages,
    resolveDeliveredInlineTransportMode,
} from './attachments';
import { canonicalSchema } from './cache';
import { safeParseJsonWithSchema, z } from './json';
import { normalizeToolName, toJsonSchema7 } from './utils';

const unknownJsonSchema = z.unknown();
const TOOL_RESULT_HOIST_NOTICE = '[Tool result media hoisted to following user message]';

type AttachmentCarrierPart = Extract<AiContentPart, { type: 'image' | 'file' }>;
type ToolOutputContentPart =
    | { type: 'text'; text: string }
    | { type: 'file-data'; data: string; mediaType: string; filename?: string }
    | { type: 'file-url'; url: string }
    | { type: 'file-id'; fileId: string | Record<string, string> }
    | { type: 'image-data'; data: string; mediaType: string }
    | { type: 'image-url'; url: string }
    | { type: 'image-file-id'; fileId: string | Record<string, string> };

interface UserAttachmentMappingResult {
    contentPart: TextPart | ImagePart | FilePart;
    manifestEntry: MediaTransportObservation;
}

type ToolAttachmentMappingResult =
    | { type: 'hoist' }
    | {
          type: 'media';
          output: ToolOutputContentPart;
          manifestEntry: MediaTransportObservation;
      }
    | {
          type: 'text';
          text: string;
          manifestEntry: MediaTransportObservation;
      };

function renderFilePart(part: Extract<AiContentPart, { type: 'file' }>): string {
    return part.textContent ?? part.fallbackText ?? '';
}

function parseToolCallArguments(argumentsJson: string): unknown {
    return safeParseJsonWithSchema(unknownJsonSchema, argumentsJson, {});
}

function buildSdkRemoteRefPart(
    part: AttachmentCarrierPart,
    remoteRef: ProviderAttachmentRemoteRef
): FilePart {
    return {
        type: 'file',
        data: remoteRef.strategy === 'url' ? new URL(remoteRef.value) : remoteRef.value,
        filename: part.name,
        mediaType: part.mimeType,
    };
}

function buildToolRemoteRefOutputPart(
    part: AttachmentCarrierPart,
    remoteRef: ProviderAttachmentRemoteRef
): ToolOutputContentPart {
    if (remoteRef.strategy === 'url') {
        return part.type === 'image'
            ? {
                  type: 'image-url',
                  url: remoteRef.value,
              }
            : {
                  type: 'file-url',
                  url: remoteRef.value,
              };
    }

    return part.type === 'image'
        ? {
              type: 'image-file-id',
              fileId: remoteRef.value,
          }
        : {
              type: 'file-id',
              fileId: remoteRef.value,
          };
}

function buildManifestEntry(options: {
    planEntry: AttachmentDeliveryPlanEntry;
    resolvedRole: 'user' | 'tool';
    transportMode: MediaTransportObservation['transportMode'];
    remoteRefStrategy?: string | null;
}): MediaTransportObservation {
    const { planEntry, resolvedRole, transportMode, remoteRefStrategy = null } = options;
    const { decision } = planEntry;

    return {
        messageIndex: planEntry.messageIndex,
        partIndex: planEntry.partIndex,
        sourceRole: planEntry.role,
        resolvedRole,
        messageContext: planEntry.messageContext,
        transportMode,
        messagePositionMode: decision.messagePositionMode,
        transportReason: decision.reason,
        remoteRefStrategy,
    };
}

async function mapUserAttachmentPart(
    part: AttachmentCarrierPart,
    planEntry: AttachmentDeliveryPlanEntry,
    context: {
        providerDriver: ProviderDriver;
        attachmentContext?: ProviderAttachmentRequestContext;
        resolvedRole?: 'user' | 'tool';
    }
): Promise<UserAttachmentMappingResult> {
    const capabilities = getProviderAttachmentCapabilities(context.providerDriver);
    const remoteRef =
        context.attachmentContext &&
        capabilities.supportsProviderFileRef &&
        (planEntry.decision.canReuseRemoteRef || planEntry.decision.shouldUpload)
            ? await resolveProviderAttachmentRemoteRef(
                  part,
                  planEntry.decision,
                  context.attachmentContext
              )
            : null;

    if (remoteRef) {
        return {
            contentPart: buildSdkRemoteRefPart(part, remoteRef),
            manifestEntry: buildManifestEntry({
                planEntry,
                resolvedRole: context.resolvedRole ?? 'user',
                transportMode: 'provider-file-ref',
                remoteRefStrategy: remoteRef.strategy,
            }),
        };
    }

    if (part.type === 'image' && part.data) {
        return {
            contentPart: {
                type: 'image',
                image: part.data,
                mediaType: part.mimeType,
            },
            manifestEntry: buildManifestEntry({
                planEntry,
                resolvedRole: context.resolvedRole ?? 'user',
                transportMode: 'inline-image',
            }),
        };
    }

    if (
        part.kind === 'pdf' &&
        capabilities.supportsDocumentInput &&
        part.base64Data &&
        planEntry.decision.transportMode !== 'inline-text'
    ) {
        return {
            contentPart: {
                type: 'file',
                data: part.base64Data,
                filename: part.name,
                mediaType: part.mimeType,
            },
            manifestEntry: buildManifestEntry({
                planEntry,
                resolvedRole: context.resolvedRole ?? 'user',
                transportMode: 'inline-base64',
            }),
        };
    }

    if (part.type === 'image') {
        return {
            contentPart: {
                type: 'text',
                text: part.fallbackText ?? '',
            },
            manifestEntry: buildManifestEntry({
                planEntry,
                resolvedRole: context.resolvedRole ?? 'user',
                transportMode: 'inline-text',
            }),
        };
    }

    return {
        contentPart: {
            type: 'text',
            text: renderFilePart(part),
        },
        manifestEntry: buildManifestEntry({
            planEntry,
            resolvedRole: context.resolvedRole ?? 'user',
            transportMode:
                planEntry.decision.transportMode === 'inline-text'
                    ? 'inline-text'
                    : resolveDeliveredInlineTransportMode(part),
        }),
    };
}

async function mapUserParts(
    content: AiContentPart[],
    deliveryPlan: AttachmentDeliveryPlan,
    context: {
        providerDriver: ProviderDriver;
        attachmentContext?: ProviderAttachmentRequestContext;
    },
    messageIndex: number,
    manifestEntries: MediaTransportObservation[]
): Promise<UserContent> {
    const parts: Array<TextPart | ImagePart | FilePart> = [];

    for (const [partIndex, part] of content.entries()) {
        if (part.type === 'text') {
            parts.push({ type: 'text', text: part.text });
            continue;
        }

        if (part.type !== 'image' && part.type !== 'file') {
            continue;
        }

        const planEntry = getAttachmentDeliveryPlanEntry(deliveryPlan, messageIndex, partIndex);
        if (!planEntry) {
            continue;
        }

        const mapped = await mapUserAttachmentPart(part, planEntry, context);
        parts.push(mapped.contentPart);
        manifestEntries.push(mapped.manifestEntry);
    }

    return parts;
}

async function mapToolAttachmentPart(
    part: AttachmentCarrierPart,
    planEntry: AttachmentDeliveryPlanEntry,
    context: {
        providerDriver: ProviderDriver;
        attachmentContext?: ProviderAttachmentRequestContext;
    }
): Promise<ToolAttachmentMappingResult> {
    const capabilities = getProviderAttachmentCapabilities(context.providerDriver);

    if (planEntry.decision.messagePositionMode === 'synthetic-user-hoist') {
        return { type: 'hoist' };
    }

    const remoteRef =
        context.attachmentContext &&
        capabilities.supportsProviderFileRef &&
        (planEntry.decision.canReuseRemoteRef || planEntry.decision.shouldUpload)
            ? await resolveProviderAttachmentRemoteRef(
                  part,
                  planEntry.decision,
                  context.attachmentContext
              )
            : null;

    if (remoteRef) {
        return {
            type: 'media',
            output: buildToolRemoteRefOutputPart(part, remoteRef),
            manifestEntry: buildManifestEntry({
                planEntry,
                resolvedRole: 'tool',
                transportMode: 'provider-file-ref',
                remoteRefStrategy: remoteRef.strategy,
            }),
        };
    }

    if (part.type === 'image' && capabilities.supportsImageInput && part.data) {
        return {
            type: 'media',
            output: {
                type: 'image-data',
                data: part.data,
                mediaType: part.mimeType,
            },
            manifestEntry: buildManifestEntry({
                planEntry,
                resolvedRole: 'tool',
                transportMode: 'inline-image',
            }),
        };
    }

    if (
        part.kind === 'pdf' &&
        capabilities.supportsDocumentInput &&
        part.base64Data &&
        planEntry.decision.transportMode !== 'inline-text'
    ) {
        return {
            type: 'media',
            output: {
                type: 'file-data',
                data: part.base64Data,
                filename: part.name,
                mediaType: part.mimeType,
            },
            manifestEntry: buildManifestEntry({
                planEntry,
                resolvedRole: 'tool',
                transportMode: 'inline-base64',
            }),
        };
    }

    return {
        type: 'text',
        text:
            part.type === 'file'
                ? renderFilePart(part)
                : (part.toolFallbackText ?? part.fallbackText ?? ''),
        manifestEntry: buildManifestEntry({
            planEntry,
            resolvedRole: 'tool',
            transportMode:
                planEntry.decision.transportMode === 'inline-text'
                    ? 'inline-text'
                    : resolveDeliveredInlineTransportMode(part),
        }),
    };
}

type AssistantMappedPart =
    | { type: 'text'; text: string }
    | FilePart
    | { type: 'reasoning'; text: string; providerOptions?: Record<string, JsonObject> };

const ASSISTANT_IMAGE_NOTICE = '[Previous assistant image]';
const MAX_INLINE_HISTORICAL_IMAGES = 16;
const MAX_INLINE_CURRENT_IMAGES = 32;
type TransferredAssistantPart = FilePart | { type: 'text'; text: string };

function historicalImageNotice(name: string, mediaType: string, path: string): string {
    return `[Historical generated image not inlined: ${name} (${mediaType}). Local path: ${path}. Use the Read tool with this path when the content is needed.]`;
}

/**
 * Keep the newest image batch whole, then cap older history to a small
 * number of inline previews. Older images travel as local paths so the
 * model can read them on demand instead of resending tens of megabytes.
 */
function selectInlineAssistantImages(messages: AiMessage[]): ReadonlySet<string> {
    const occurrences: string[] = [];
    let lastBatch: string[] = [];
    for (const [messageIndex, message] of messages.entries()) {
        if (message.role !== 'assistant' || !Array.isArray(message.content)) continue;
        const batch: string[] = [];
        for (const [partIndex, part] of message.content.entries()) {
            if (part.type === 'asset' && part.asset.mediaType.startsWith('image/')) {
                batch.push(`${messageIndex}:${partIndex}`);
            }
        }
        if (batch.length > 0) {
            occurrences.push(...batch);
            lastBatch = batch;
        }
    }
    if (occurrences.length === 0) return new Set();
    const inlineCount = Math.min(
        occurrences.length,
        Math.max(
            MAX_INLINE_HISTORICAL_IMAGES,
            Math.min(lastBatch.length, MAX_INLINE_CURRENT_IMAGES)
        )
    );
    return new Set(occurrences.slice(-inlineCount));
}

async function mapAssistantContentParts(
    content: AiMessage['content'],
    context: ProviderAttachmentRequestContext | undefined,
    inlineImageOccurrences: ReadonlySet<string>,
    messageIndex: number,
    transferred: TransferredAssistantPart[]
): Promise<AssistantMappedPart[]> {
    if (!Array.isArray(content)) {
        return content ? [{ type: 'text', text: content }] : [];
    }

    const parts: AssistantMappedPart[] = [];

    for (const [partIndex, part] of content.entries()) {
        if (part.type === 'asset') {
            if (!context?.host.resolveAssistantImage || !part.asset.mediaType.startsWith('image/'))
                continue;
            if (
                context.driver !== 'google' &&
                !inlineImageOccurrences.has(`${messageIndex}:${partIndex}`)
            ) {
                const path = await context.host.resolveAssistantImagePath?.(part.asset, {
                    signal: context.signal,
                });
                context.signal.throwIfAborted();
                if (path) {
                    transferred.push({
                        type: 'text',
                        text: historicalImageNotice(part.asset.name, part.asset.mediaType, path),
                    });
                    continue;
                }
            }
            context.signal.throwIfAborted();
            const image = await context.host.resolveAssistantImage(part.asset, {
                model: context.modelId,
                signal: context.signal,
            });
            context.signal.throwIfAborted();
            if (!image.data.byteLength) continue;
            const file: FilePart = {
                type: 'file',
                mediaType: image.mediaType,
                data: image.data,
                providerOptions: part.providerOptions,
            };
            if (context.driver === 'google') {
                parts.push(file);
            } else {
                // OpenAI-compatible providers do not accept assistant image parts.
                // Carry the image into the next user turn so the model can still
                // answer questions about the generated result.
                transferred.push(file);
            }
            continue;
        }
        if (part.type === 'text') {
            parts.push({ type: 'text', text: part.text });
            continue;
        }

        if (part.type === 'reasoning') {
            // R9：不要用 supportsReasoning 硬 gate。metadata 可能错误地报告 reasoning=0，
            // 是否真正发送交给 provider / AI SDK 决定；无法回放的 reasoning 会被 SDK 跳过。
            parts.push({
                type: 'reasoning',
                text: part.text,
                ...(part.providerOptions ? { providerOptions: part.providerOptions } : {}),
            });
            continue;
        }

        if (part.type === 'file') {
            parts.push({
                type: 'text',
                text: renderFilePart(part),
            });
        }
    }

    return parts;
}

function attachTransferredImages(
    content: UserContent,
    transferred: TransferredAssistantPart[]
): UserContent {
    if (!transferred.length) return content;
    const parts: UserContent = Array.isArray(content) ? content : [{ type: 'text', text: content }];
    return [{ type: 'text', text: ASSISTANT_IMAGE_NOTICE }, ...transferred.splice(0), ...parts];
}

function buildToolResultHoistNotice(message: Pick<AiMessage, 'name' | 'tool_call_id'>): string {
    const lines = ['[Tool result attachments]', `tool: ${message.name || 'unknown_tool'}`];

    if (message.tool_call_id) {
        lines.push(`tool_call_id: ${message.tool_call_id}`);
    }

    return lines.join('\n');
}

async function mapToolMessage(
    message: AiMessage,
    deliveryPlan: AttachmentDeliveryPlan,
    context: {
        providerDriver: ProviderDriver;
        attachmentContext?: ProviderAttachmentRequestContext;
    },
    messageIndex: number,
    manifestEntries: MediaTransportObservation[]
): Promise<ModelMessage[]> {
    const toolName = message.name || 'unknown_tool';

    if (!Array.isArray(message.content)) {
        const content: ToolContent = [
            {
                type: 'tool-result',
                toolCallId: message.tool_call_id || '',
                toolName,
                output: {
                    type: 'text',
                    value: message.content,
                },
            },
        ];

        return [
            {
                role: 'tool',
                content,
            },
        ];
    }

    const outputParts: ToolOutputContentPart[] = [];
    const hoistedAttachments: Array<{
        part: AttachmentCarrierPart;
        planEntry: AttachmentDeliveryPlanEntry;
    }> = [];

    for (const [partIndex, part] of message.content.entries()) {
        if (part.type === 'text') {
            outputParts.push({ type: 'text', text: part.text });
            continue;
        }

        if (part.type !== 'image' && part.type !== 'file') {
            continue;
        }

        const planEntry = getAttachmentDeliveryPlanEntry(deliveryPlan, messageIndex, partIndex);
        if (!planEntry) {
            continue;
        }

        const mappedPart = await mapToolAttachmentPart(part, planEntry, context);
        if (mappedPart.type === 'hoist') {
            hoistedAttachments.push({ part, planEntry });
            continue;
        }

        outputParts.push({
            type: 'text',
            text: part.anchorText ?? '',
        });
        manifestEntries.push(mappedPart.manifestEntry);

        if (mappedPart.type === 'text') {
            outputParts.push({
                type: 'text',
                text: mappedPart.text,
            });
            continue;
        }

        outputParts.push(mappedPart.output);
    }

    const content: ToolContent = [
        {
            type: 'tool-result',
            toolCallId: message.tool_call_id || '',
            toolName,
            output:
                outputParts.length === 0
                    ? {
                          type: 'text',
                          value: hoistedAttachments.length > 0 ? TOOL_RESULT_HOIST_NOTICE : '',
                      }
                    : outputParts.length === 1 && outputParts[0]!.type === 'text'
                      ? {
                            type: 'text',
                            value: outputParts[0]!.text,
                        }
                      : {
                            type: 'content',
                            value: outputParts,
                        },
        },
    ];

    const mappedMessages: ModelMessage[] = [
        {
            role: 'tool',
            content,
        },
    ];

    if (hoistedAttachments.length > 0) {
        const hoistedContent: UserContent = [
            {
                type: 'text',
                text: buildToolResultHoistNotice(message),
            },
        ];

        for (const hoistedAttachment of hoistedAttachments) {
            hoistedContent.push({
                type: 'text',
                text: hoistedAttachment.part.anchorText ?? '',
            });
            const mapped = await mapUserAttachmentPart(
                hoistedAttachment.part,
                hoistedAttachment.planEntry,
                {
                    providerDriver: context.providerDriver,
                    attachmentContext: context.attachmentContext,
                    resolvedRole: 'user',
                }
            );
            hoistedContent.push(mapped.contentPart);
            manifestEntries.push(mapped.manifestEntry);
        }

        mappedMessages.push({
            role: 'user',
            content: hoistedContent,
        });
    }

    return mappedMessages;
}

export interface BuildModelMessagesResult {
    messages: ModelMessage[];
    transport: MediaTransportObservation[];
}

interface BuildModelMessagesOptions {
    messages: AiMessage[];
    providerDriver: ProviderDriver;
    modelId: string;
    supportsReasoning?: boolean;
    attachmentContext?: ProviderAttachmentRequestContext;
}

export async function buildModelMessages(
    options: BuildModelMessagesOptions
): Promise<BuildModelMessagesResult> {
    const mappedMessages: ModelMessage[] = [];
    const pendingHoistedToolAttachmentMessages: ModelMessage[] = [];
    const transferredImages: TransferredAssistantPart[] = [];
    const manifestEntries: MediaTransportObservation[] = [];
    const inlineImageOccurrences = selectInlineAssistantImages(options.messages);
    const deliveryPlan = planAttachmentDeliveryForMessages({
        messages: options.messages,
        providerDriver: options.providerDriver,
        modelId: options.modelId,
    });
    const flushPendingHoistedToolAttachmentMessages = (): void => {
        if (pendingHoistedToolAttachmentMessages.length === 0) {
            return;
        }

        mappedMessages.push(...pendingHoistedToolAttachmentMessages.splice(0));
    };

    for (const [messageIndex, message] of options.messages.entries()) {
        if (
            message.role !== 'assistant' &&
            Array.isArray(message.content) &&
            message.content.some((part) => part.type === 'asset')
        )
            throw new AiError(AiErrorCode.UNSUPPORTED_INPUT);
        if (message.role === 'system') {
            flushPendingHoistedToolAttachmentMessages();
            mappedMessages.push({
                role: 'system',
                content: typeof message.content === 'string' ? message.content : '',
            });
            continue;
        }

        if (message.role === 'user') {
            flushPendingHoistedToolAttachmentMessages();
            const content = Array.isArray(message.content)
                ? await mapUserParts(
                      message.content,
                      deliveryPlan,
                      {
                          providerDriver: options.providerDriver,
                          attachmentContext: options.attachmentContext,
                      },
                      messageIndex,
                      manifestEntries
                  )
                : message.content;
            mappedMessages.push({
                role: 'user',
                content: attachTransferredImages(content, transferredImages),
            });
            continue;
        }

        if (message.role === 'tool') {
            const toolMappedMessages = await mapToolMessage(
                message,
                deliveryPlan,
                {
                    providerDriver: options.providerDriver,
                    attachmentContext: options.attachmentContext,
                },
                messageIndex,
                manifestEntries
            );

            for (const mappedMessage of toolMappedMessages) {
                if (mappedMessage.role === 'user') {
                    pendingHoistedToolAttachmentMessages.push(mappedMessage);
                    continue;
                }

                mappedMessages.push(mappedMessage);
            }
            continue;
        }

        flushPendingHoistedToolAttachmentMessages();
        const contentParts = await mapAssistantContentParts(
            message.content,
            options.attachmentContext,
            inlineImageOccurrences,
            messageIndex,
            transferredImages
        );
        const toolCallParts: ToolCallPart[] =
            message.tool_calls?.flatMap((toolCall) => {
                const toolName = normalizeToolName(toolCall.name);
                if (!toolName) {
                    return [];
                }

                return [
                    {
                        type: 'tool-call' as const,
                        toolCallId: toolCall.id,
                        toolName,
                        input: parseToolCallArguments(toolCall.arguments),
                        providerOptions: toolCall.providerOptions,
                    },
                ];
            }) ?? [];

        if (contentParts.length === 0 && toolCallParts.length === 0) {
            mappedMessages.push({
                role: 'assistant',
                content: '',
            });
            continue;
        }

        const onlyContentPart = contentParts[0];
        if (
            toolCallParts.length === 0 &&
            contentParts.length === 1 &&
            onlyContentPart?.type === 'text'
        ) {
            mappedMessages.push({
                role: 'assistant',
                content: onlyContentPart.text,
            });
            continue;
        }

        mappedMessages.push({
            role: 'assistant',
            content: [...contentParts, ...toolCallParts],
        });
    }

    flushPendingHoistedToolAttachmentMessages();

    return {
        messages: mappedMessages,
        transport: manifestEntries,
    };
}

export function buildToolSet(tools?: AiToolDefinition[]): ToolSet | undefined {
    if (!tools || tools.length === 0) {
        return undefined;
    }

    return Object.fromEntries(
        [...tools]
            .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
            .map((toolDefinition) => {
                const inputSchema = toJsonSchema7(canonicalSchema(toolDefinition.input_schema));
                if (!inputSchema) {
                    throw new Error(`Invalid tool input schema: ${toolDefinition.name}`);
                }

                return [
                    toolDefinition.name,
                    tool({
                        description: toolDefinition.description,
                        inputSchema: jsonSchema(inputSchema),
                    }),
                ];
            })
    );
}
