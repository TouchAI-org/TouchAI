<script setup lang="ts">
    import WebSearchCitation from '@/views/SearchView/components/WebSearch/WebSearchCitation.vue';

    const url = 'http://127.0.0.1:3456/dashboard';
    const source = { id: 'src-1', index: 1, title: url, url, snippet: 'Local dashboard' };
</script>

<template>
    <div
        class="touchai-markdown touchai-markdown--default bg-background p-10 font-serif text-compact"
    >
        <p class="paragraph-node">
            本地仪表盘：
            <WebSearchCitation :source="source" />
            已经启动。
        </p>
    </div>
</template>
