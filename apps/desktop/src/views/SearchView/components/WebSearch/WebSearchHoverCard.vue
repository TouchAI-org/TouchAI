<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->
<template>
    <span
        data-slot="web-search-hover-card"
        @mousedown.capture="handleMouseDown"
        @pointerdown.capture="handleMouseDown"
        @click.capture="handleClick"
    >
        <HoverCardRoot :open-delay="700" :close-delay="300">
            <InlineLink>
                <template #icon><SourceFavicon :source="source" :size="12" /></template>
                <HoverCardTrigger v-if="preview" as-child>
                    <slot />
                </HoverCardTrigger>
                <slot v-else />
            </InlineLink>
            <HoverTooltipContent
                v-if="preview"
                side="bottom"
                align="start"
                class="web-search-citation__preview"
            >
                <a
                    :href="source.url"
                    target="_blank"
                    rel="noopener noreferrer"
                    draggable="false"
                    tabindex="-1"
                    class="flex flex-col gap-1 text-left no-underline"
                    @mousedown.prevent
                    @click="handleClick"
                >
                    <span
                        v-if="preview.address"
                        class="flex items-center gap-1.5 text-text-secondary"
                    >
                        <SourceFavicon :source="source" :size="16" />
                        <span class="min-w-0">{{ preview.address }}</span>
                    </span>
                    <span v-if="preview.title" class="font-medium">{{ preview.title }}</span>
                    <span v-if="preview.snippet" class="text-text-secondary">
                        {{ preview.snippet }}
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
    import { computed } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import type { WebSearchSource } from '@/app/api/tools/results';
    import { openExternalLink } from '@/app/api/windows/external';
    import { closestAnchor, selectionIntersectsElement } from '@/utils/externalLinks';

    import { isExternalHttpUrl } from './citations';
    import SourceFavicon from './SourceFavicon.vue';

    const props = defineProps<{ source: WebSearchSource; label: string }>();
    function detailKey(text: string): string {
        const withScheme = isExternalHttpUrl(text);
        if (!withScheme && (!text.includes('.') || /\s/.test(text))) return text;
        try {
            // A bare host is a common label for an HTTPS link; paths, queries and fragments matter.
            if (text.startsWith('//')) return new URL(`https:${text}`).href;
            return new URL(withScheme ? text : `https://${text}`).href;
        } catch {
            return text;
        }
    }

    const preview = computed(() => {
        const shown = new Set([detailKey(props.label.trim())]);
        function newDetail(value = ''): string {
            const text = value.trim();
            if (!text) return '';
            const key = detailKey(text);
            if (shown.has(key)) return '';
            shown.add(key);
            return text;
        }
        const address = newDetail(props.source.url);
        const title = newDetail(props.source.title);
        const snippet = newDetail(props.source.snippet);
        return address || title || snippet ? { address, title, snippet } : undefined;
    });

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
