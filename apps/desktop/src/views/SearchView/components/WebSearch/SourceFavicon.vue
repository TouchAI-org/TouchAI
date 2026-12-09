<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->
<template>
    <span
        aria-hidden="true"
        class="flex shrink-0 items-center justify-center overflow-hidden rounded-full leading-none text-text-tertiary"
        :style="tileStyle"
    >
        <img
            v-if="imageAvailable"
            :src="currentSrc"
            alt=""
            draggable="false"
            class="size-full object-cover"
            @error="advance"
            @load="rememberLoaded"
        />
        <AppIcon v-else name="globe" class="size-full" />
    </span>
</template>

<script setup lang="ts">
    import { computed, ref, watch } from 'vue';

    import AppIcon from '@/components/AppIcon.vue';

    import { buildFaviconCandidates, faviconHost, rememberFavicon } from './favicon';

    interface Props {
        /** 只需要站点名与可选图标，让引用与卡片复用同一份展示逻辑。 */
        source: { url: string; favicon?: string };
        size: number;
    }

    const props = defineProps<Props>();

    const candidates = ref(buildFaviconCandidates(props.source));
    const candidateIndex = ref(0);

    const currentSrc = computed(() => candidates.value[candidateIndex.value] ?? '');
    const hasIcon = computed(() => candidates.value.length > 0);
    const imageAvailable = computed(() => hasIcon.value && Boolean(currentSrc.value));
    const tileStyle = computed(() => ({
        width: `${props.size}px`,
        height: `${props.size}px`,
    }));

    /** getter 数组按值比较；写成单个 getter 返回新数组会让流式 chunk 反复触发。 */
    watch([() => props.source.url, () => props.source.favicon], () => {
        candidates.value = buildFaviconCandidates(props.source);
        candidateIndex.value = 0;
    });

    /** Exhausted candidates fall back to the shared neutral site icon. */
    function advance(): void {
        if (candidateIndex.value < candidates.value.length - 1) {
            candidateIndex.value += 1;
            return;
        }

        candidates.value = [];
        candidateIndex.value = 0;
    }

    function rememberLoaded(): void {
        rememberFavicon(faviconHost(props.source.url), currentSrc.value);
    }
</script>
