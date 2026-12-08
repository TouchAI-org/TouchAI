<!--
  SITE ADAPTATION of apps/desktop/src/views/SearchView/components/QuickSearchPanel/index.vue (TouchAI pr-920, e62eb2b9).
  QuickSearchPanel needs the native file index, so this renders its template — the real ResultPanel/ResultItem/
  ResultShortcut — with the values the panel computes for an "@" reference in a fresh window: non-compact grid
  layout (useLayout: preferredViewMode 'grid', 88px tiles, 8px gap, up to 7 columns), referenceMode shortcuts,
  "{total} 项" status and the Mod+G view toggle. Results are fixed sample files; icons stand in for OS file icons.
-->
<template>
    <ResultPanel
        data-testid="quick-search-panel"
        layout="grid"
        :list-id="listId"
        :list-label="t('search.results.files')"
        :active-item-id="highlightedIndex >= 0 ? `${listId}-${highlightedIndex}` : undefined"
        :viewport-height="viewportHeight"
        :viewport-padding="EDGE"
        preserve-focus
        :status="[t('quickSearch.status.total', { total: files.length })]"
        :shortcuts="shortcuts"
    >
        <div class="quick-search-grid" :style="gridStyle">
            <ResultItem
                v-for="(item, index) in files"
                :id="`${listId}-${index}`"
                :key="item.path"
                role="option"
                :aria-selected="index === highlightedIndex"
                :tabindex="-1"
                layout="grid"
                :label="item.label"
                :description="item.path"
                :tooltip="item.path"
                :segments="splitNameByTokens(item.label, tokens)"
                :icon-src="item.icon"
                icon-fit="contain"
                :highlighted="index === highlightedIndex"
            />
        </div>
        <template #actions>
            <ResultShortcut
                data-testid="quick-search-view-toggle"
                as="button"
                :keys="['Ctrl', 'G']"
                :label="t('quickSearch.view.switchToList')"
                separator="+"
                :aria-label="t('quickSearch.view.switchToList')"
            />
        </template>
    </ResultPanel>
</template>

<script setup lang="ts">
    import { ResultItem, ResultPanel, ResultShortcut, type ResultPanelShortcut } from '@/components/ui/result-panel';
    import { t } from '@/i18n';
    import { buildMatchTokens, splitNameByTokens } from '@/utils/searchHighlight';

    const props = defineProps<{
        query: string;
        files: { label: string; path: string; icon: string }[];
        highlightedIndex: number;
        /** Grid columns useLayout computes for the panel width (6 at the 600px mock window). */
        columns: number;
    }>();
    const ITEM = 88;
    const EDGE = 8;
    const GAP = 8;
    const listId = 'file-picker-kb';
    const tokens = buildMatchTokens(props.query);
    const rows = Math.max(1, Math.min(2, Math.ceil(props.files.length / props.columns)));
    const viewportHeight = 2 * EDGE + rows * ITEM + (rows - 1) * GAP;
    const gridStyle = {
        gridTemplateColumns: `repeat(${props.columns}, minmax(0, 1fr))`,
        gap: `${GAP}px`,
    };
    const shortcuts: ResultPanelShortcut[] = [
        { keys: props.highlightedIndex < 0 ? ['↓'] : ['↑', '↓'], label: t('search.results.navigate') },
        ...(props.highlightedIndex >= 0
            ? [{ keys: ['Enter', 'Tab'], separator: '/', label: t('search.results.reference') }]
            : []),
        { keys: ['Esc'], label: t('search.results.close') },
    ];
</script>
