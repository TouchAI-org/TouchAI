<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->
<script setup lang="ts">
    import { computed } from 'vue';

    import {
        webSearchHostname,
        webSearchSiteName,
        type WebSearchSource,
    } from '@/app/api/tools/results';

    import WebSearchHoverCard from './WebSearchHoverCard.vue';

    const props = defineProps<{ source: WebSearchSource }>();
    const hostname = computed(() => webSearchHostname(props.source.url));
    const citationLabel = computed(
        () => props.source.title?.trim() || webSearchSiteName(props.source.url)
    );
</script>

<template>
    <WebSearchHoverCard
        :source="source"
        :label="citationLabel"
        class="web-search-citation"
        data-slot="web-search-citation"
    >
        <a
            :href="source.url"
            target="_blank"
            rel="noopener noreferrer"
            draggable="false"
            :aria-label="citationLabel + ', ' + hostname"
        >
            <span class="web-search-citation__label">{{ citationLabel }}</span>
        </a>
    </WebSearchHoverCard>
</template>
