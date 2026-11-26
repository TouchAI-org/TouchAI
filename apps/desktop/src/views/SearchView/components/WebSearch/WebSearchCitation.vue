<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->
<script setup lang="ts">
    import { InlineLink } from '@components/ui/inline-link';
    import { HoverTooltipContent } from '@components/ui/tooltip';
    import { HoverCardRoot, HoverCardTrigger } from 'reka-ui';
    import { computed } from 'vue';

    import {
        webSearchHostname,
        webSearchSiteName,
        type WebSearchSource,
    } from '@/app/api/tools/results';

    import SourceFavicon from './SourceFavicon.vue';

    const props = defineProps<{ source: WebSearchSource }>();
    const hostname = computed(() => webSearchHostname(props.source.url));
    const citationLabel = computed(
        () => props.source.title?.trim() || webSearchSiteName(props.source.url)
    );
</script>

<template>
    <span class="web-search-citation" data-slot="web-search-citation">
        <HoverCardRoot :open-delay="300" :close-delay="100">
            <InlineLink>
                <template #icon><SourceFavicon :source="source" :size="12" /></template>
                <HoverCardTrigger as-child>
                    <a
                        :href="source.url"
                        target="_blank"
                        rel="noopener noreferrer"
                        :aria-label="citationLabel + ', ' + hostname"
                    >
                        <span class="web-search-citation__label">{{ citationLabel }}</span>
                    </a>
                </HoverCardTrigger>
            </InlineLink>
            <HoverTooltipContent side="bottom" align="start">
                <a
                    :href="source.url"
                    target="_blank"
                    rel="noopener noreferrer"
                    tabindex="-1"
                    class="block text-left no-underline"
                    @mousedown.prevent
                >
                    <span class="flex items-center gap-1.5 text-text-secondary">
                        <SourceFavicon :source="source" :size="16" />
                        {{ hostname }}
                    </span>
                    <span class="mt-1 block font-medium">{{ source.title }}</span>
                    <span v-if="source.snippet" class="mt-1 block text-text-secondary">
                        {{ source.snippet }}
                    </span>
                </a>
            </HoverTooltipContent>
        </HoverCardRoot>
    </span>
</template>
