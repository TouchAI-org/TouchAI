<script setup lang="ts">
    import { Button } from '@components/ui/button';
    import { computed } from 'vue';

    import { getAvailableAppUpdateVersion } from '@/app/api/updates/contracts';
    import { useAppUpdateState } from '@/composables/useAppUpdateState';
    import { t } from '@/i18n';

    defineEmits<{
        (event: 'click'): void;
    }>();

    const updateState = useAppUpdateState();
    const availableVersion = computed(() => getAvailableAppUpdateVersion(updateState.value));
</script>

<template>
    <Button
        v-if="availableVersion"
        variant="soft"
        size="xs"
        class="shrink-0 gap-2 bg-surface-sunken px-2.5 leading-5 font-normal enabled:hover:bg-surface-selected"
        data-testid="settings-update-available-badge"
        aria-controls="settings-update-section"
        @click="$emit('click')"
    >
        <span aria-hidden="true" class="h-1.5 w-1.5 shrink-0 rounded-full bg-status-warning" />
        {{ t('settings.general.update.availableBadge', { version: availableVersion }) }}
    </Button>
</template>
