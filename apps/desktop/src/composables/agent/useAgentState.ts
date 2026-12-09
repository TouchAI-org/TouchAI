// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { computed, onUnmounted, ref } from 'vue';

import type { SessionMessage, TaskViewSnapshot } from '@/app/api/agent';
import { useAgentApi } from '@/app/api/agent';

export interface UseAgentStateOptions {
    onChunk?: (content: string) => void;
    onModelSelected?: (target: { modelId: string; providerId: number }) => void;
    onTurnStarted?: (target: { sessionId: number; turnId: number }) => void;
}

interface DetachTaskViewOptions {
    preserveSession?: boolean;
}

/**
 * 提取最近一条有效 assistant 输出。
 */
function extractLatestAssistantBuffers(history: SessionMessage[]): {
    response: string;
    reasoning: string;
} {
    for (let index = history.length - 1; index >= 0; index -= 1) {
        const message = history[index];
        if (message?.role !== 'assistant') {
            continue;
        }

        if (message.isError || message.isCancelled || message.isRetrying) {
            continue;
        }

        return {
            response: message.content,
            reasoning: message.reasoning ?? '',
        };
    }

    return {
        response: '',
        reasoning: '',
    };
}

/**
 * Agent 任务状态层：
 * - 订阅任务快照
 * - 把任务快照投影成页面可直接消费的响应式状态
 * - 不负责发起任务，也不负责持久化会话恢复
 */
export function useAgentState(options: UseAgentStateOptions = {}) {
    const agent = useAgentApi();
    const isLoading = ref(false);
    const error = ref<Error | null>(null);
    const response = ref('');
    const reasoning = ref('');
    const currentSessionId = ref<number | null>(null);
    const sessionHistory = ref<SessionMessage[]>([]);
    const attachedTaskId = ref<string | null>(null);
    const taskStatus = ref<TaskViewSnapshot['status'] | null>(null);
    const currentModel = ref<TaskViewSnapshot['currentModel']>(null);
    const pendingUserMessages = ref<TaskViewSnapshot['pendingUserMessages']>([]);
    const pendingToolApproval = ref<TaskViewSnapshot['pendingToolApproval']>(null);
    const pendingApprovalQueue = ref<TaskViewSnapshot['pendingApprovals']>([]);
    const pendingUserQuestion = ref<TaskViewSnapshot['pendingUserQuestion']>(null);
    const hasError = computed(() => error.value !== null);
    const hasResponse = computed(() => response.value.length > 0);

    let unsubscribeTask: (() => void) | null = null;
    let taskSubscriptionGeneration = 0;
    let lastObservedModelSwitchCount = 0;

    let lastObservedTurnId: number | null = null;
    let lastDeliveredResponse = '';

    function clearObservedTaskState() {
        attachedTaskId.value = null;
        taskStatus.value = null;
        currentModel.value = null;
        pendingUserMessages.value = [];
        pendingToolApproval.value = null;
        pendingApprovalQueue.value = [];
        pendingUserQuestion.value = null;
        lastObservedModelSwitchCount = 0;
        lastObservedTurnId = null;
        isLoading.value = false;
    }

    function clearTransientBuffers() {
        response.value = '';
        reasoning.value = '';
        error.value = null;
        lastDeliveredResponse = '';
    }

    function releaseTaskSubscription() {
        taskSubscriptionGeneration += 1;
        unsubscribeTask?.();
        unsubscribeTask = null;
    }

    /**
     * 将任务快照同步到页面状态。
     */
    function applyTaskSnapshot(snapshot: TaskViewSnapshot) {
        attachedTaskId.value = snapshot.taskId;
        currentSessionId.value = snapshot.sessionId;
        sessionHistory.value = snapshot.sessionHistory;
        pendingToolApproval.value = snapshot.pendingToolApproval;
        pendingApprovalQueue.value = snapshot.pendingApprovals;
        pendingUserQuestion.value = snapshot.pendingUserQuestion;
        pendingUserMessages.value = snapshot.pendingUserMessages;
        taskStatus.value = snapshot.status;
        currentModel.value = snapshot.currentModel;
        isLoading.value = snapshot.status === 'running' || snapshot.status === 'waiting_approval';
        error.value =
            snapshot.status === 'failed' && snapshot.error ? new Error(snapshot.error) : null;

        const buffers = extractLatestAssistantBuffers(snapshot.sessionHistory);
        response.value = buffers.response;
        reasoning.value = buffers.reasoning;

        // 更新会话内容
        // 对外仍保留“增量 chunk 回调”的体验，但内部真相源已经变成任务快照，所以这里用前后 diff 恢复增量。
        if (buffers.response.startsWith(lastDeliveredResponse)) {
            const appended = buffers.response.slice(lastDeliveredResponse.length);
            if (appended) {
                options.onChunk?.(appended);
            }
        }
        lastDeliveredResponse = buffers.response;

        // 更新模型选择
        if (
            snapshot.currentModel &&
            snapshot.modelSwitchCount > lastObservedModelSwitchCount &&
            snapshot.currentModel.providerId !== null
        ) {
            options.onModelSelected?.({
                modelId: snapshot.currentModel.modelId,
                providerId: snapshot.currentModel.providerId,
            });
        }

        if (
            snapshot.turnId !== null &&
            snapshot.sessionId !== null &&
            snapshot.turnId !== lastObservedTurnId
        ) {
            options.onTurnStarted?.({
                sessionId: snapshot.sessionId,
                turnId: snapshot.turnId,
            });
        }

        lastObservedModelSwitchCount = snapshot.modelSwitchCount;
        lastObservedTurnId = snapshot.turnId;
    }

    /**
     * 解除当前任务订阅并清空本地状态。
     */
    function detachTaskView(options: DetachTaskViewOptions = {}) {
        releaseTaskSubscription();
        clearObservedTaskState();
        clearTransientBuffers();

        if (options.preserveSession) {
            return;
        }

        currentSessionId.value = null;
        sessionHistory.value = [];
    }

    /**
     * 挂接到指定任务并开始接收快照。
     */
    function attachTaskView(taskId: string, initialSnapshot?: TaskViewSnapshot) {
        // Cancel stale task updates without clearing the visible conversation.
        releaseTaskSubscription();
        clearObservedTaskState();
        clearTransientBuffers();
        const generation = taskSubscriptionGeneration;

        if (initialSnapshot) {
            applyTaskSnapshot(initialSnapshot);
        }

        try {
            unsubscribeTask = agent.subscribeTask(taskId, (snapshot) => {
                if (generation !== taskSubscriptionGeneration || snapshot.taskId !== taskId) {
                    return;
                }
                applyTaskSnapshot(snapshot);
            });
        } catch (rawError) {
            releaseTaskSubscription();
            clearObservedTaskState();
            clearTransientBuffers();
            error.value = rawError instanceof Error ? rawError : new Error(String(rawError));
        }
    }

    /**
     * 重置页面瞬时缓冲，但保留任务挂接关系。
     */
    function resetTaskViewState() {
        clearTransientBuffers();
    }

    onUnmounted(() => {
        detachTaskView();
    });

    return {
        isLoading,
        error,
        response,
        reasoning,
        hasError,
        hasResponse,
        currentSessionId,
        sessionHistory,
        attachedTaskId,
        taskStatus,
        currentModel,
        pendingUserMessages,
        pendingToolApproval,
        pendingApprovalQueue,
        pendingUserQuestion,
        attachTaskView,
        detachTaskView,
        resetTaskViewState,
    };
}
