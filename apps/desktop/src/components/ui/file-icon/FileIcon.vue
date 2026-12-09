<script lang="ts">
    import type { AppIconName } from '@/components/appIconMap';

    // Pierre supplies language/tool glyphs and filename matching. Like T3 Code,
    // supplement document/media formats outside its built-in set with Lucide.
    const supplementalTypes = {
        pdf: { icon: 'file-type', extensions: ['pdf'] },
        word: { icon: 'document-text', extensions: ['doc', 'docx', 'odt', 'rtf'] },
        powerpoint: { icon: 'presentation', extensions: ['ppt', 'pptx', 'odp'] },
        audio: {
            icon: 'file-audio',
            extensions: ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus'],
        },
        video: { icon: 'file-video', extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v'] },
    } satisfies Record<string, { icon: AppIconName; extensions: string[] }>;
</script>

<script setup lang="ts">
    import { computed, onMounted } from 'vue';

    import AppIcon from '@/components/AppIcon.vue';
    import { getPathExtension } from '@/utils/path';

    import { ensurePierreFileIconSprite, resolvePierreFileIcon } from './pierre';

    const props = defineProps<{ name: string; mimeType?: string }>();

    const fileType = computed<{ type: string; icon?: AppIconName; symbol?: string }>(() => {
        if (props.mimeType === 'application/x-directory' || /[\\/]$/.test(props.name)) {
            return { type: 'folder', icon: 'folder' };
        }
        const extension = getPathExtension(props.name);
        for (const [type, { icon, extensions }] of Object.entries(supplementalTypes)) {
            if (extensions.includes(extension)) return { type, icon };
        }
        const resolved = resolvePierreFileIcon(props.name);
        const type = ['default', 'text'].includes(resolved.token) ? 'document' : resolved.token;
        return { type, symbol: resolved.name };
    });

    onMounted(ensurePierreFileIconSprite);
</script>

<template>
    <AppIcon
        v-if="fileType.icon"
        :name="fileType.icon"
        data-slot="file-icon"
        :data-file-type="fileType.type"
        aria-hidden="true"
        focusable="false"
        class="size-4 shrink-0"
    />
    <svg
        v-else
        data-slot="file-icon"
        :data-file-type="fileType.type"
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 16 16"
        class="size-4 shrink-0"
    >
        <use :href="`#${fileType.symbol}`" />
    </svg>
</template>

<style scoped>
    /* Match Pierre's type colours; document/media supplements share that palette. */
    [data-slot='file-icon'] {
        color: var(--color-file-icon-gray);
    }
    [data-slot='file-icon']:is(
        [data-file-type='biome'],
        [data-file-type='typescript'],
        [data-file-type='c'],
        [data-file-type='cpp'],
        [data-file-type='docker'],
        [data-file-type='python'],
        [data-file-type='vscode'],
        [data-file-type='webpack'],
        [data-file-type='word']
    ) {
        color: var(--color-file-icon-blue);
    }
    [data-slot='file-icon']:is(
        [data-file-type='bash'],
        [data-file-type='markdown'],
        [data-file-type='svgo'],
        [data-file-type='vue']
    ) {
        color: var(--color-file-icon-green);
    }
    [data-slot='file-icon']:is(
        [data-file-type='claude'],
        [data-file-type='html'],
        [data-file-type='json'],
        [data-file-type='rust'],
        [data-file-type='svg'],
        [data-file-type='swift'],
        [data-file-type='zig'],
        [data-file-type='zip'],
        [data-file-type='powerpoint']
    ) {
        color: var(--color-file-icon-orange);
    }
    [data-slot='file-icon']:is(
        [data-file-type='astro'],
        [data-file-type='database'],
        [data-file-type='vite'],
        [data-file-type='audio'],
        [data-file-type='video']
    ) {
        color: var(--color-file-icon-purple);
    }
    [data-slot='file-icon']:is(
        [data-file-type='pdf'],
        [data-file-type='npm'],
        [data-file-type='postcss'],
        [data-file-type='ruby'],
        [data-file-type='svelte'],
        [data-file-type='yml']
    ) {
        color: var(--color-file-icon-red);
    }
    [data-slot='file-icon']:is(
        [data-file-type='babel'],
        [data-file-type='browserslist'],
        [data-file-type='javascript']
    ) {
        color: var(--color-file-icon-yellow);
    }
    [data-slot='file-icon']:is(
        [data-file-type='bootstrap'],
        [data-file-type='css'],
        [data-file-type='eslint'],
        [data-file-type='terraform'],
        [data-file-type='wasm']
    ) {
        color: var(--color-file-icon-indigo);
    }
    [data-slot='file-icon']:is(
        [data-file-type='go'],
        [data-file-type='oxc'],
        [data-file-type='react'],
        [data-file-type='tailwind']
    ) {
        color: var(--color-file-icon-cyan);
    }
    [data-slot='file-icon']:is(
        [data-file-type='graphql'],
        [data-file-type='image'],
        [data-file-type='sass']
    ) {
        color: var(--color-file-icon-pink);
    }
    [data-slot='file-icon']:is(
        [data-file-type='mcp'],
        [data-file-type='prettier'],
        [data-file-type='table']
    ) {
        color: var(--color-file-icon-teal);
    }
    [data-slot='file-icon'][data-file-type='git'] {
        color: var(--color-file-icon-vermilion);
    }
    [data-slot='file-icon'][data-file-type='bun'] {
        color: var(--color-file-icon-mauve);
    }
</style>
