<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<template>
    <VisualReplyFrame
        :source="html"
        :create-srcdoc="createArtifactSrcdoc"
        :title="title || t('visualReply.frame.title')"
    />
</template>

<script setup lang="ts">
    import VisualReplyFrame from '@/components/VisualReplyFrame.vue';
    import { t } from '@/i18n';
    import { createArtifactSrcdoc } from '@/utils/visualReply/iframe';

    defineProps<{ html: string; title?: string }>();
</script>
