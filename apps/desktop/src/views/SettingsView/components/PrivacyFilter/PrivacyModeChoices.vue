<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { VisualChoiceGroup } from '@components/ui/visual-choice-group';
    import { computed } from 'vue';

    import modelScene from '@/assets/privacy/model.svg';
    import rulesScene from '@/assets/privacy/rules.svg';
    import { t } from '@/i18n';

    const mode = defineModel<'model' | 'rules'>({ required: true });
    defineProps<{ disabled: boolean }>();

    const options = computed(() => [
        {
            value: 'model' as const,
            image: modelScene,
            label: t('settings.privacyFilter.mode.model'),
            testId: 'privacy-filter-mode-model',
        },
        {
            value: 'rules' as const,
            image: rulesScene,
            label: t('settings.privacyFilter.mode.rules'),
            testId: 'privacy-filter-mode-rules',
        },
    ]);
</script>

<template>
    <VisualChoiceGroup
        v-model="mode"
        :options="options"
        :disabled="disabled"
        :aria-label="t('settings.privacyFilter.mode.label')"
        class="w-full max-w-88"
    />
</template>
