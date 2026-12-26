// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import { TOUCHAI_BUILTIN_SYSTEM_PROMPT } from '@/app/workflows/agent/instructions';
import {
    buildCurrentLanguageSystemPrompt,
    getCurrentModelLanguageContext,
} from '@/app/workflows/agent/language';
import { createPromptInputSnapshot } from '@/modules/agent';
import type {
    AttachmentReference,
    InputHistorySnapshot,
    PersistedImageSettings,
    PromptAssembly,
    PromptFragment,
    PromptFragmentSource,
    PromptSnapshot,
    StartSessionTaskOptions,
    TaskExecutionMode,
} from '@/modules/agent/contracts';
import { type AttachmentIndex, inspectAttachments } from '@/modules/attachments';
import { loadSelectedSkills, summarizeLoadedSkills } from '@/modules/skills';
import { visualReplySystemPrompt } from '@/prompts/visualReply';
import { awaitAbortable } from '@/utils/abort';
import { readPngPixelSize } from '@/utils/imageSignature';

const TOOL_DISCIPLINE_SYSTEM_PROMPT = [
    '你可以使用本轮请求提供的工具。',
    '当用户明确要求“调用工具”或要求执行某个必须依赖工具的动作时，必须实际发起对应工具调用，不能只用文字承诺自己会去做。',
    '当用户要求升级模型、切换到更强模型、切到更高一级模型，且 `builtin__upgrade_model` 可用时，必须直接调用 `builtin__upgrade_model`，参数为 {}。',
    '不要先输出“我来帮你升级模型”这类占位文本；应先调用工具，再基于工具结果继续回复。',
].join('\n');

const BACKGROUND_MODE_PROMPT = [
    '当前任务允许在前台页面失焦、隐藏或切换会话后继续运行。',
    '除非用户主动取消，或工具审批明确被拒绝，否则应继续完成原始任务。',
].join('\n');

export const IMAGE_TO_CHAT_MEMORY = [
    '上一轮使用的是生图模型。',
    '当前已切换到对话模型；历史中的生成图片属于前文上下文，不要声称它们是本轮由你生成的。',
].join('\n');

const PROMPT_SOURCE_ORDER: PromptFragmentSource[] = [
    'override',
    'platform',
    'policy',
    'agent_profile',
    'session_memory',
    'mode',
    'feature',
    'skill',
    'user_append',
];

interface ComposePromptSnapshotOptions {
    operation?: 'language' | 'image';
    prompt: string;
    image?: StartSessionTaskOptions['image'];
    attachments?: AttachmentIndex[];
    inputSnapshot?: InputHistorySnapshot;
    executionMode?: TaskExecutionMode;
    override?: string[];
    platform?: string[];
    policy?: string[];
    agentProfile?: string[];
    sessionMemory?: string[];
    mode?: string[];
    feature?: string[];
    skillContext?: string[];
    userAppend?: string[];
    signal?: AbortSignal;
    diagnostics?: { error(message: string, error: unknown): void };
}

export function summarizeImageSettings(
    image: StartSessionTaskOptions['image'] | undefined,
    attachments: ReadonlyArray<
        Pick<AttachmentReference, 'id' | 'originPath' | 'attachmentId' | 'hash'>
    >
): PersistedImageSettings | undefined {
    const region = image?.region;
    const attachmentIndex = region
        ? attachments.findIndex((attachment) => attachment.id === region.attachmentId)
        : -1;
    const regionAttachment = attachmentIndex >= 0 ? attachments[attachmentIndex] : undefined;
    const maskSize = region ? readPngPixelSize(region.mask) : undefined;
    const regionWidth = region?.width && region.width > 0 ? region.width : maskSize?.width;
    const regionHeight = region?.height && region.height > 0 ? region.height : maskSize?.height;
    return {
        count: image?.count ?? 1,
        ...(image?.size ? { size: image.size } : {}),
        ...(image?.quality ? { quality: image.quality } : {}),
        ...(region
            ? {
                  region: {
                      attachmentOriginPath: regionAttachment?.originPath ?? '',
                      ...(regionWidth && regionHeight
                          ? { width: regionWidth, height: regionHeight }
                          : {}),
                      ...(regionAttachment ? { attachmentIndex } : {}),
                      ...(regionAttachment?.attachmentId !== undefined
                          ? { attachmentRecordId: regionAttachment.attachmentId }
                          : {}),
                      ...(regionAttachment?.hash ? { attachmentHash: regionAttachment.hash } : {}),
                      ...(region.expand ? { expand: region.expand } : {}),
                  },
              }
            : {}),
    };
}

function buildFragments(source: PromptFragmentSource, contents: string[]): PromptFragment[] {
    return contents
        .map((content) => content.trim())
        .filter(Boolean)
        .map((content) => ({
            id: crypto.randomUUID(),
            source,
            content,
        }));
}

async function summarizeAttachments(
    attachments: AttachmentIndex[],
    signal?: AbortSignal
): Promise<PromptAssembly['attachments']> {
    const inspections = await awaitAbortable(() => inspectAttachments(attachments, signal), signal);
    signal?.throwIfAborted();

    return inspections.map((inspection) => ({
        id: inspection.attachment.id,
        alias: inspection.meta.alias,
        name: inspection.attachment.name,
        type: inspection.attachment.type,
        size: inspection.size,
        mimeType: inspection.mimeType,
        originPath: inspection.attachment.originPath,
        attachmentId: inspection.meta.attachmentId,
        hash: inspection.meta.hash,
        derivedKind: inspection.kind,
        semanticIntent: inspection.semanticIntent,
        supportStatus: inspection.supportStatus,
    }));
}

async function buildPromptAssembly(options: ComposePromptSnapshotOptions): Promise<PromptAssembly> {
    options.signal?.throwIfAborted();
    const executionMode = options.executionMode ?? 'foreground';
    const modelLanguageContext = getCurrentModelLanguageContext();
    if (options.operation === 'image') {
        return {
            executionMode,
            modelLanguageContext,
            fragments: [],
            userPrompt: options.prompt,
            attachments: [],
            skills: [],
        };
    }
    const platformFragments = [
        ...(options.platform ?? [TOUCHAI_BUILTIN_SYSTEM_PROMPT]),
        buildCurrentLanguageSystemPrompt(modelLanguageContext),
        ...(options.platform ? [] : [visualReplySystemPrompt]),
    ];
    const fragmentsBySource: Record<PromptFragmentSource, PromptFragment[]> = {
        override: buildFragments('override', options.override ?? []),
        platform: buildFragments('platform', platformFragments),
        policy: buildFragments('policy', options.policy ?? [TOOL_DISCIPLINE_SYSTEM_PROMPT]),
        agent_profile: buildFragments('agent_profile', options.agentProfile ?? []),
        session_memory: buildFragments('session_memory', options.sessionMemory ?? []),
        mode: buildFragments(
            'mode',
            options.mode ?? (executionMode === 'background' ? [BACKGROUND_MODE_PROMPT] : [])
        ),
        feature: buildFragments('feature', options.feature ?? []),
        skill: buildFragments('skill', options.skillContext ?? []),
        user_append: buildFragments('user_append', options.userAppend ?? []),
    };

    return {
        executionMode,
        modelLanguageContext,
        fragments: PROMPT_SOURCE_ORDER.flatMap((source) => fragmentsBySource[source]),
        userPrompt: options.prompt,
        attachments: await summarizeAttachments(options.attachments ?? [], options.signal),
        skills: [],
    };
}

/**
 * 统一装配并冻结当前 turn 的 prompt 快照。
 */
export async function composePromptSnapshot(
    options: ComposePromptSnapshotOptions
): Promise<PromptSnapshot> {
    const loadedSkills =
        options.operation === 'image'
            ? []
            : await awaitAbortable(
                  () =>
                      loadSelectedSkills(
                          options.inputSnapshot?.skills ?? [],
                          'user_tag',
                          options.signal
                      ),
                  options.signal
              );
    options.signal?.throwIfAborted();
    const skills = summarizeLoadedSkills(loadedSkills);
    const skillContextFragments = loadedSkills.map((skill) => skill.contextText);
    const assembly = await buildPromptAssembly({
        ...options,
        skillContext: skillContextFragments,
    });
    options.signal?.throwIfAborted();

    const inputSnapshot = createPromptInputSnapshot(options.inputSnapshot, {
        includeText: options.operation === 'image' || Boolean(options.image),
    });
    const image =
        options.operation === 'image' || options.image
            ? summarizeImageSettings(options.image, options.attachments ?? [])
            : undefined;
    const snapshot = {
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        executionMode: assembly.executionMode,
        modelLanguageContext: assembly.modelLanguageContext,
        ...(options.operation ? { operation: options.operation } : {}),
        ...(image ? { image } : {}),
        fragments: assembly.fragments,
        userPrompt: assembly.userPrompt,
        attachments: assembly.attachments,
        skills,
        systemPrompt: assembly.fragments
            .map((fragment) => fragment.content)
            .join('\n\n')
            .trim(),
        ...(inputSnapshot ? { inputSnapshot } : {}),
    };

    return snapshot;
}
