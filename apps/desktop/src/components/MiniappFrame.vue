<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3. -->

<template>
    <VisualReplyFrame
        :source="source"
        :title="title"
        :create-srcdoc="createMiniappSrcdoc"
        :theme-source="miniappThemeSource"
        @ready="emit('ready')"
        @error="emit('error', $event)"
        @resize="emit('resize', $event)"
        @dispose="emit('dispose')"
    />
</template>

<script setup lang="ts">
    import { createMiniappSrcdoc } from '@/components/miniapps/document';
    import { miniappThemeSource } from '@/components/miniapps/runtimeTheme';

    import VisualReplyFrame from './VisualReplyFrame.vue';

    defineProps<{ source: string; title: string }>();
    const emit = defineEmits<{
        ready: [];
        error: [message: string];
        resize: [height: number];
        dispose: [];
    }>();
</script>
