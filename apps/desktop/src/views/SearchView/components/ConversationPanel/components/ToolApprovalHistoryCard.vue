<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->
<template>
    <div v-if="isResolved" :class="ROOT_CLASS" :data-approval-status="approval.status">
        <div class="tool-call-log-line">
            <span class="tool-call-log-verb">{{ stateLabel }}</span>
            <span class="tool-call-log-content" data-no-i18n="true" translate="no">
                {{ approval.command }}
            </span>
        </div>
    </div>
</template>

<script setup lang="ts">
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
</script>
