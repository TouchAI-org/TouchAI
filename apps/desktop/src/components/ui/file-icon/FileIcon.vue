<script lang="ts">
    import type { AppIconName } from '@/components/appIconMap';

    const fileTypes = {
        pdf: { icon: 'document-text', extensions: ['pdf'] },
        word: { icon: 'document-text', extensions: ['doc', 'docx', 'odt', 'rtf'] },
        table: { icon: 'file-spreadsheet', extensions: ['xls', 'xlsx', 'ods', 'csv', 'tsv'] },
        powerpoint: { icon: 'presentation', extensions: ['ppt', 'pptx', 'odp'] },
        markdown: { icon: 'document-text', extensions: ['md', 'mdx', 'markdown'] },
        json: { icon: 'file-json', extensions: ['json', 'jsonc', 'jsonl', 'json5'] },
        yaml: { icon: 'file-code', extensions: ['yaml', 'yml'] },
        html: { icon: 'file-code', extensions: ['html', 'htm'] },
        javascript: { icon: 'file-code', extensions: ['js', 'jsx', 'mjs', 'cjs'] },
        typescript: { icon: 'file-code', extensions: ['ts', 'tsx', 'mts', 'cts'] },
        vue: { icon: 'file-code', extensions: ['vue'] },
        python: { icon: 'file-code', extensions: ['py', 'pyw', 'ipynb'] },
        rust: { icon: 'file-code', extensions: ['rs'] },
        console: {
            icon: 'terminal',
            extensions: ['sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd'],
        },
        database: { icon: 'database', extensions: ['sql', 'sqlite', 'sqlite3', 'db'] },
        image: {
            icon: 'file-image',
            extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'heic', 'ico'],
        },
        audio: {
            icon: 'file-audio',
            extensions: ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus'],
        },
        video: { icon: 'file-video', extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v'] },
        zip: {
            icon: 'file-archive',
            extensions: ['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar'],
        },
        document: { icon: 'document-text', extensions: ['txt', 'text', 'log'] },
    } satisfies Record<string, { icon: AppIconName; extensions: string[] }>;
</script>

<script setup lang="ts">
    import { computed } from 'vue';

    import AppIcon from '@/components/AppIcon.vue';
    import { getPathExtension } from '@/utils/path';

    const props = defineProps<{ name: string; mimeType?: string }>();

    const fileType = computed<{ type: string; icon: AppIconName }>(() => {
        if (props.mimeType === 'application/x-directory' || /[\\/]$/.test(props.name)) {
            return { type: 'folder', icon: 'folder' };
        }
        const extension = getPathExtension(props.name);
        for (const [type, { icon, extensions }] of Object.entries(fileTypes)) {
            if (extensions.includes(extension)) return { type, icon };
        }
        return { type: 'document', icon: 'document-text' };
    });
</script>

<template>
    <AppIcon
        :name="fileType.icon"
        data-slot="file-icon"
        :data-file-type="fileType.type"
        aria-hidden="true"
        focusable="false"
        class="size-4 shrink-0"
    />
</template>
