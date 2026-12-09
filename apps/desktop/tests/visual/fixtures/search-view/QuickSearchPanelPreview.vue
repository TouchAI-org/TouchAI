<template>
    <div class="flex min-h-screen justify-center bg-background-primary p-8 font-serif">
        <div
            data-search-input-surface
            class="search-view-container search-view-surface-card search-surface-elevated relative flex min-h-15 flex-col overflow-hidden border-0"
            style="width: 750px; height: 218px"
        >
            <SearchBar :query-text="query" :start-dragging="noop" />
            <QuickSearchPanel :open="true" :search-query="query" @content-resize="noop" />
        </div>
    </div>
</template>

<script setup lang="ts">
    import { nextTick, onMounted, ref } from 'vue';

    import { setLocale } from '@/i18n';
    import QuickSearchPanel from '@/views/SearchView/components/QuickSearchPanel/index.vue';
    import SearchBar from '@/views/SearchView/components/SearchBar/index.vue';

    import { providePreviewCapabilities } from './previewDeps';

    providePreviewCapabilities();
    setLocale('en-US');

    const query = ref('');
    onMounted(() => {
        void nextTick(() => {
            query.value = 'touchai-visual-fixture';
        });
    });

    async function noop() {
        // Preview only.
    }
</script>
