<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<template>
    <div v-if="toolCalls && toolCalls.length > 0" class="tool-call-inline-section w-full">
        <button
            type="button"
            class="tool-call-inline-trigger"
            :aria-expanded="isExpanded"
            @click="toggleSection"
        >
            <div class="tool-call-inline-main">
                <span class="tool-call-inline-icon">
                    <AppIcon name="tool" class="h-3.5 w-3.5" />
                </span>
                <ActivityLabel :active="hasExecutingTools && !isExpanded">
                    {{ summaryText }}
                </ActivityLabel>
                <span
                    v-if="latestToolName"
                    class="tool-call-inline-latest"
                    data-no-i18n="true"
                    translate="no"
                >
                    {{ latestToolName }}
                </span>
            </div>
            <div class="tool-call-inline-meta">
                <span v-if="hasPendingTools" class="tool-call-inline-running">
                    {{
                        t(
                            hasExecutingTools
                                ? 'common.running'
                                : 'conversation.toolCall.waitingApproval'
                        )
                    }}
                </span>
                <span v-else-if="hasErrorTools" class="tool-call-inline-error">
                    {{ t('conversation.toolCall.hasErrors') }}
                </span>
                <span v-else-if="hasCancelledTools" class="tool-call-inline-cancelled">
                    {{ t('common.cancelled') }}
                </span>
                <span v-else>{{ t('conversation.toolCall.completed') }}</span>
                <AppIcon
                    name="chevron-right"
                    :class="
                        isExpanded
                            ? 'h-4 w-4 rotate-90 transition-transform'
                            : 'h-4 w-4 transition-transform'
                    "
                />
            </div>
        </button>
        <MotionCollapse :open="isExpanded" lazy>
            <div class="tool-call-inline-panel mt-2 space-y-3">
                <ToolCallItem
                    v-for="toolCall in toolCalls"
                    :key="toolCall.id"
                    :tool-call="toolCall"
                />
            </div>
        </MotionCollapse>
    </div>
</template>

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import MotionCollapse from '@components/MotionCollapse.vue';
    import ActivityLabel from '@components/ui/activity-label/ActivityLabel.vue';
    import { computed, ref, watch } from 'vue';

    import type { ToolCallInfo } from '@/app/api/agent/history';
    import { t } from '@/i18n';

    import ToolCallItem from './ToolCallItem.vue';

    interface Props {
        toolCalls?: ToolCallInfo[];
        messageContent: string;
    }

    const props = defineProps<Props>();

    const isExpanded = ref(false);
    const manualOverride = ref(false);

    const totalTools = computed(() => props.toolCalls?.length ?? 0);
    const completedTools = computed(() => {
        return (
            props.toolCalls?.filter(
                (tc) => tc.status !== 'executing' && tc.status !== 'awaiting_approval'
            ).length ?? 0
        );
    });
    const latestToolName = computed(() => {
        return props.toolCalls?.[props.toolCalls.length - 1]?.name;
    });
    const hasExecutingTools = computed(
        () => props.toolCalls?.some((tool) => tool.status === 'executing') ?? false
    );
    const hasPendingTools = computed(
        () =>
            props.toolCalls?.some(
                (tc) => tc.status === 'executing' || tc.status === 'awaiting_approval'
            ) ?? false
    );
    const hasErrorTools = computed(
        () => props.toolCalls?.some((tc) => tc.status === 'error') ?? false
    );
    const hasCancelledTools = computed(
        () => props.toolCalls?.some((tc) => tc.status === 'cancelled') ?? false
    );
    const summaryText = computed(() => {
        if (hasPendingTools.value) {
            return t('conversation.toolCall.summaryRunning', {
                completed: completedTools.value,
                total: totalTools.value,
            });
        }

        return t('conversation.toolCall.summaryComplete', {
            total: totalTools.value,
        });
    });

    function toggleSection() {
        isExpanded.value = !isExpanded.value;
        manualOverride.value = true;
    }

    // 当有工具正在执行时自动展开
    watch(
        hasPendingTools,
        (isExecuting) => {
            if (isExecuting && !manualOverride.value) {
                isExpanded.value = true;
            }
        },
        { immediate: true }
    );

    // 当消息内容从空变为非空时自动折叠
    watch(
        () => props.messageContent,
        (newContent, oldContent) => {
            if (newContent && !oldContent && !manualOverride.value) {
                isExpanded.value = false;
            }
        }
    );
</script>

<style scoped>
    .tool-call-inline-section {
        margin-top: 0;
        font-size: 13px;
    }

    /* Layout only: the surface comes from the shared card roles. */
    .tool-call-inline-trigger {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        padding: 0.45rem 0.65rem;
        border: 0.5px solid var(--color-hairline);
        border-radius: var(--radius-card);
        background: var(--color-card);
        color: var(--color-text-secondary);
        transition:
            border-color var(--duration-quick) var(--ease-smooth-out),
            background-color var(--duration-quick) var(--ease-smooth-out),
            color var(--duration-quick) var(--ease-smooth-out);
    }

    .tool-call-inline-trigger:hover {
        background: var(--color-card-hover);
        color: var(--color-card-foreground);
    }

    .tool-call-inline-main {
        display: flex;
        align-items: center;
        min-width: 0;
        gap: 0.45rem;
        font-size: 12px;
        font-weight: 500;
    }

    .tool-call-inline-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--color-text-tertiary);
    }

    .tool-call-inline-latest {
        max-width: 14rem;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        color: var(--color-text-tertiary);
        font-size: 12px;
    }

    .tool-call-inline-meta {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        font-size: 12px;
        color: var(--color-text-tertiary);
        flex-shrink: 0;
    }

    .tool-call-inline-running {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        color: var(--color-status-running);
    }

    .tool-call-inline-error {
        color: var(--color-status-danger);
    }

    .tool-call-inline-cancelled {
        color: var(--color-text-tertiary);
    }

    .tool-call-inline-panel {
        padding: 0.45rem;
        border: 0.5px solid var(--color-hairline);
        border-radius: var(--radius-card);
        background: var(--color-canvas);
    }
</style>
