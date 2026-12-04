<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->
<template>
    <span
        ref="root"
        data-slot="web-search-hover-card"
        @mousedown.capture="handleMouseDown"
        @pointerdown.capture="handleMouseDown"
        @click.capture="handleClick"
    >
        <HoverCardRoot v-model:open="isOpen" :open-delay="700" :close-delay="300">
            <InlineLink :data-preview-active="isOpen ? '' : undefined">
                <template #icon><SourceFavicon :source="source" :size="12" /></template>
                <HoverCardTrigger as-child>
                    <slot />
                </HoverCardTrigger>
            </InlineLink>
            <HoverTooltipContent
                side="bottom"
                align="start"
                class="web-search-citation__preview select-text"
            >
                <a
                    :href="source.url"
                    target="_blank"
                    rel="noopener noreferrer"
                    draggable="false"
                    tabindex="-1"
                    class="block text-left no-underline"
                    @click="handleClick"
                >
                    <span class="flex items-center gap-1.5 text-text-secondary">
                        <SourceFavicon :source="source" :size="16" />
                        {{ hostname }}
                    </span>
                    <span class="mt-1 block font-medium">{{ source.title || hostname }}</span>
                    <span v-if="source.snippet" class="mt-1 block text-text-secondary">
                        {{ source.snippet }}
                    </span>
                </a>
            </HoverTooltipContent>
        </HoverCardRoot>
    </span>
</template>

<script setup lang="ts">
    import { InlineLink } from '@components/ui/inline-link';
    import { HoverTooltipContent } from '@components/ui/tooltip';
    import { HoverCardRoot, HoverCardTrigger } from 'reka-ui';
    import { computed, onMounted, onUpdated, ref } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { webSearchHostname, type WebSearchSource } from '@/app/api/tools/results';
    import { openExternalLink } from '@/app/api/windows/external';
    import { closestAnchor, selectionIntersectsElement } from '@/utils/externalLinks';

    import { isExternalHttpUrl } from './citations';
    import SourceFavicon from './SourceFavicon.vue';

    const props = defineProps<{ source: WebSearchSource }>();
    const hostname = computed(() => webSearchHostname(props.source.url));
    const isOpen = ref(false);
    const root = ref<HTMLElement | null>(null);

    function removeNativeLinkTitle(): void {
        root.value?.querySelector<HTMLAnchorElement>('a.link-node')?.removeAttribute('title');
    }

    onMounted(removeNativeLinkTitle);
    onUpdated(removeNativeLinkTitle);

    function clickedExternalUrl(target: EventTarget | null): string | null {
        const href = closestAnchor(target)?.getAttribute('href')?.trim() ?? '';
        return href && isExternalHttpUrl(href) ? href : null;
    }

    function handleMouseDown(event: MouseEvent): void {
        const anchor = closestAnchor(event.target);
        if (anchor && selectionIntersectsElement(anchor)) {
            event.preventDefault();
        }
    }

    function handleClick(event: MouseEvent): void {
        const anchor = closestAnchor(event.target);
        const url = clickedExternalUrl(event.target);
        if (!anchor || !url) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        if (selectionIntersectsElement(anchor)) {
            return;
        }

        void openExternalLink(url).catch((error: unknown) => {
            log.error('[WebSearchHoverCard] Failed to open external link:', error);
        });
    }
</script>

<style scoped>
    .web-search-citation__preview {
        width: min(var(--container-md), var(--reka-popper-available-width));
        max-width: min(var(--container-md), var(--reka-popper-available-width));
        overflow-x: hidden;
    }

    .web-search-citation__preview :deep(a) {
        min-width: 0;
        overflow-wrap: anywhere;
    }
</style>
