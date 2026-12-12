<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { VisualChoiceGroup } from '@components/ui/visual-choice-group';
    import { computed } from 'vue';

    import type { SearchRoutingStrategy } from '@/app/api/settings/tools';
    import autoScene from '@/assets/search-strategy/auto.svg';
    import defaultScene from '@/assets/search-strategy/default.svg';
    import priorityScene from '@/assets/search-strategy/priority.svg';
    import { t } from '@/i18n';

    defineOptions({ name: 'SearchStrategyChoices' });

    const strategy = defineModel<SearchRoutingStrategy>({ required: true });
    defineProps<{ disabled: boolean }>();

    const options = computed(() => [
        {
            value: 'capability' as const,
            image: autoScene,
            label: t('settings.search.strategy.capability'),
            testId: 'search-strategy-capability',
        },
        {
            value: 'manual' as const,
            image: defaultScene,
            label: t('settings.search.strategy.manual'),
            testId: 'search-strategy-manual',
        },
        {
            value: 'priority' as const,
            image: priorityScene,
            label: t('settings.search.strategy.priority'),
            testId: 'search-strategy-priority',
        },
    ]);
</script>

<template>
    <VisualChoiceGroup
        v-model="strategy"
        image-size="compact"
        :options="options"
        :disabled="disabled"
        :aria-label="t('settings.search.strategy')"
    />
</template>
