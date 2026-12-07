<script lang="ts">
    import type { Component } from 'vue';

    import IconAudio from '~icons/material-icon-theme/audio';
    import IconConsole from '~icons/material-icon-theme/console';
    import IconDatabase from '~icons/material-icon-theme/database';
    import IconDocument from '~icons/material-icon-theme/document';
    import IconFolder from '~icons/material-icon-theme/folder-base';
    import IconHtml from '~icons/material-icon-theme/html';
    import IconImage from '~icons/material-icon-theme/image';
    import IconJavascript from '~icons/material-icon-theme/javascript';
    import IconJson from '~icons/material-icon-theme/json';
    import IconMarkdown from '~icons/material-icon-theme/markdown';
    import IconPdf from '~icons/material-icon-theme/pdf';
    import IconPowerpoint from '~icons/material-icon-theme/powerpoint';
    import IconPython from '~icons/material-icon-theme/python';
    import IconRust from '~icons/material-icon-theme/rust';
    import IconTable from '~icons/material-icon-theme/table';
    import IconTypescript from '~icons/material-icon-theme/typescript';
    import IconVideo from '~icons/material-icon-theme/video';
    import IconVue from '~icons/material-icon-theme/vue';
    import IconWord from '~icons/material-icon-theme/word';
    import IconYaml from '~icons/material-icon-theme/yaml';
    import IconZip from '~icons/material-icon-theme/zip';

    const fileTypes = {
        pdf: { icon: IconPdf, extensions: ['pdf'] },
        word: { icon: IconWord, extensions: ['doc', 'docx', 'odt', 'rtf'] },
        table: { icon: IconTable, extensions: ['xls', 'xlsx', 'ods', 'csv', 'tsv'] },
        powerpoint: { icon: IconPowerpoint, extensions: ['ppt', 'pptx', 'odp'] },
        markdown: { icon: IconMarkdown, extensions: ['md', 'mdx', 'markdown'] },
        json: { icon: IconJson, extensions: ['json', 'jsonc', 'jsonl', 'json5'] },
        yaml: { icon: IconYaml, extensions: ['yaml', 'yml'] },
        html: { icon: IconHtml, extensions: ['html', 'htm'] },
        javascript: { icon: IconJavascript, extensions: ['js', 'jsx', 'mjs', 'cjs'] },
        typescript: { icon: IconTypescript, extensions: ['ts', 'tsx', 'mts', 'cts'] },
        vue: { icon: IconVue, extensions: ['vue'] },
        python: { icon: IconPython, extensions: ['py', 'pyw', 'ipynb'] },
        rust: { icon: IconRust, extensions: ['rs'] },
        console: {
            icon: IconConsole,
            extensions: ['sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd'],
        },
        database: { icon: IconDatabase, extensions: ['sql', 'sqlite', 'sqlite3', 'db'] },
        image: {
            icon: IconImage,
            extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'heic', 'ico'],
        },
        audio: { icon: IconAudio, extensions: ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus'] },
        video: { icon: IconVideo, extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v'] },
        zip: { icon: IconZip, extensions: ['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar'] },
        document: { icon: IconDocument, extensions: ['txt', 'text', 'log'] },
    } satisfies Record<string, { icon: Component; extensions: string[] }>;
</script>

<script setup lang="ts">
    import { computed } from 'vue';

    import { getPathExtension } from '@/utils/path';

    const props = defineProps<{ name: string; mimeType?: string }>();

    const fileType = computed(() => {
        if (props.mimeType === 'application/x-directory' || /[\\/]$/.test(props.name)) {
            return { type: 'folder', icon: IconFolder };
        }
        const extension = getPathExtension(props.name);
        for (const [type, { icon, extensions }] of Object.entries(fileTypes)) {
            if (extensions.includes(extension)) return { type, icon };
        }
        return { type: 'document', icon: IconDocument };
    });
</script>

<template>
    <component
        :is="fileType.icon"
        data-slot="file-icon"
        :data-file-type="fileType.type"
        aria-hidden="true"
        focusable="false"
        class="size-4 shrink-0"
    />
</template>
