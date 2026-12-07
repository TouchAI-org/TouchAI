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
    /* Preserve Pierre's distinct silhouettes; use the app's shared colour roles. */
    [data-slot='file-icon'] {
        color: var(--color-text-secondary);
    }
    [data-slot='file-icon']:is(
        [data-file-type='typescript'],
        [data-file-type='c'],
        [data-file-type='cpp'],
        [data-file-type='css'],
        [data-file-type='docker'],
        [data-file-type='go'],
        [data-file-type='python'],
        [data-file-type='react'],
        [data-file-type='word']
    ) {
        color: var(--color-badge-blue-foreground);
    }
    [data-slot='file-icon']:is(
        [data-file-type='bash'],
        [data-file-type='table'],
        [data-file-type='vue']
    ) {
        color: var(--color-badge-green-foreground);
    }
    [data-slot='file-icon']:is(
        [data-file-type='html'],
        [data-file-type='javascript'],
        [data-file-type='rust'],
        [data-file-type='git'],
        [data-file-type='svelte'],
        [data-file-type='powerpoint']
    ) {
        color: var(--color-badge-orange-foreground);
    }
    [data-slot='file-icon']:is(
        [data-file-type='astro'],
        [data-file-type='graphql'],
        [data-file-type='audio'],
        [data-file-type='video']
    ) {
        color: var(--color-badge-purple-foreground);
    }
</style>
