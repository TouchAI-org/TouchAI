import type {
    ReasoningMessagePart,
    SessionMessage,
    TextMessagePart,
    ToolCallInfo,
    ToolCallMessagePart,
} from '../contracts/history';
import type { AiTextPhase } from '../contracts/presentation';

export type SessionStatusReminderKind = 'completed' | 'failed' | 'waiting_approval';

const RUN_PART_TYPES = new Set([
    'reasoning',
    'tool_call',
    'approval',
    'context_compaction',
    'user_message',
]);
const RUN_ACTIVITY_PART_TYPES = new Set(['reasoning', 'tool_call', 'user_message']);

export interface AssistantRunSplit<T> {
    run: T[];
    tail: T[];
}

/** The conversation and notifications share the boundary after the last work part. */
export function splitAssistantRun<T extends { type: string }>(
    parts: readonly T[]
): AssistantRunSplit<T> {
    let lastRunIndex = -1;
    for (let index = parts.length - 1; index >= 0; index -= 1) {
        if (RUN_PART_TYPES.has(parts[index]!.type)) {
            lastRunIndex = index;
            break;
        }
    }
    return { run: parts.slice(0, lastRunIndex + 1), tail: parts.slice(lastRunIndex + 1) };
}

/** Fold reasoning, tools and in-turn steering; keep plain text and compaction as-is. */
export function hasRunActivity(parts: readonly { type: string }[]): boolean {
    return parts.some((part) => RUN_ACTIVITY_PART_TYPES.has(part.type));
}

/**
 * 创建带唯一 ID 的文本消息片段。
 */
export function createTextPart(content: string, phase?: AiTextPhase): TextMessagePart {
    const part: TextMessagePart = {
        id: crypto.randomUUID(),
        type: 'text',
        content,
    };
    if (phase) {
        part.phase = phase;
    }
    return part;
}

/** 创建自包含的工具调用片段；工具数据随片段一起存储，不再维护影子数组。 */
export function createToolCallPart(toolCall: ToolCallInfo): ToolCallMessagePart {
    return {
        id: crypto.randomUUID(),
        type: 'tool_call',
        toolCall,
    };
}

/** 从消息片段中按顺序派生全部工具调用。`parts` 是唯一真相源。 */
export function selectToolCalls(message: SessionMessage): ToolCallInfo[] {
    return message.parts
        .filter((part): part is ToolCallMessagePart => part.type === 'tool_call')
        .map((part) => part.toolCall);
}

/** 按调用 ID 查找工具调用片段。 */
export function findToolCallPart(
    message: SessionMessage,
    callId: string
): ToolCallMessagePart | undefined {
    return message.parts.find(
        (part): part is ToolCallMessagePart =>
            part.type === 'tool_call' && part.toolCall.id === callId
    );
}

/** 创建保留到达顺序、独立流式状态与耗时信息的思考片段。 */
export function createReasoningPart(
    content: string,
    isStreaming = false,
    startedAt = isStreaming ? Date.now() : undefined
): ReasoningMessagePart {
    const part: ReasoningMessagePart = {
        id: crypto.randomUUID(),
        type: 'reasoning',
        content,
        isStreaming,
    };

    if (startedAt !== undefined) {
        part.startedAt = startedAt;
    }

    return part;
}
