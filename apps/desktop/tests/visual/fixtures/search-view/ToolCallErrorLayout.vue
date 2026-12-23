<template>
    <div class="bg-background-primary p-6">
        <div class="mx-auto w-full max-w-3xl">
            <ToolCallItem :tool-call="toolCall" :live="false" />
        </div>
    </div>
</template>

<script setup lang="ts">
    import type { ToolCallInfo } from '@/app/api/agent/history';
    import ToolCallItem from '@/views/SearchView/components/ConversationPanel/components/ToolCallItem.vue';

    const showStatusOnly = new URLSearchParams(window.location.search).get('output') === 'status';
    const toolCall: ToolCallInfo = {
        id: 'call-bash-error',
        name: 'bash',
        namespacedName: 'bash',
        source: 'mcp',
        sourceLabel: 'MCP 工具',
        arguments: {
            command: Array.from(
                { length: 30 },
                (_, index) => `const vitePath${index} = await import('vite');`
            ).join('\n'),
        },
        result: showStatusOnly ? '' : '未找到工具：bash',
        isError: true,
        status: 'error',
        durationMs: 8,
    };
</script>
