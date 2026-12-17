<script setup lang="ts">
    import { DEFAULT_PRIVACY_FILTER_SETTINGS } from '@/app/api/privacy';
    import MarkdownContent from '@/components/MarkdownContent.vue';

    import remoteImage from '../search-view/photos/alpine-lake.jpg?url&no-inline';
    import { providePreviewCapabilities } from '../search-view/previewDeps';

    const props = defineProps<{ privacyEnabled: boolean }>();

    providePreviewCapabilities({
        getPrivacyFilterSettings: () => ({
            ...DEFAULT_PRIVACY_FILTER_SETTINGS,
            enabled: props.privacyEnabled,
        }),
    });

    const content = [
        '![Remote destination](https:/receiver.example.test/pixel?value=privacy-test)',
        '',
        `![Local asset](${remoteImage})`,
    ].join('\n');
</script>

<template>
    <div class="p-4">
        <MarkdownContent :content="content" />
    </div>
</template>
