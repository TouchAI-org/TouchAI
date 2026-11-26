<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->
<!--
  A resolved approval is a text result, not a card: the same one-line log the
  built-in tools use, with the decision as the verb. The command follows it and
  the original prompt title stays available as a tooltip.
-->

<template>
    <Tooltip v-if="isResolved" as-child :text="approval.title || undefined">
        <div :class="ROOT_CLASS" :data-approval-status="approval.status">
            <div class="tool-call-log-line">
                <span :class="['tool-call-log-verb', verbClass]">{{ stateLabel }}</span>
                <span class="tool-call-log-content" data-no-i18n="true" translate="no">
                    {{ ` ${approval.command}` }}
                </span>
            </div>
        </div>
    </Tooltip>
</template>

<script setup lang="ts">
    import { Tooltip } from '@components/ui/tooltip';
    import { computed } from 'vue';

    import type { ToolApprovalInfo } from '@/app/api/agent/history';
    import { t } from '@/i18n';

    interface Props {
        approval: ToolApprovalInfo;
    }

    const props = defineProps<Props>();

    const ROOT_CLASS =
        'tool-call-log-wrapper paragraph-node touchai-markdown touchai-markdown--default';

    const isResolved = computed(
        () => props.approval.status === 'rejected' || props.approval.status === 'cancelled'
    );
    const stateLabel = computed(() =>
        props.approval.status === 'cancelled'
            ? t('askUser.history.cancelledBadge')
            : t('askUser.history.rejectedBadge')
    );
    const verbClass = computed(() =>
        props.approval.status === 'cancelled'
            ? 'tool-approval-verb--neutral'
            : 'tool-approval-verb--warning'
    );
</script>

<style scoped>
    .tool-approval-verb--warning {
        color: var(--color-status-warning);
    }

    .tool-approval-verb--neutral {
        color: var(--color-text-tertiary);
    }
</style>
