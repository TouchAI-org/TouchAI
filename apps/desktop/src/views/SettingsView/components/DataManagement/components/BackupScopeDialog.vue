<script setup lang="ts">
    import { Accordion, AccordionCheckboxGroup } from '@components/ui/accordion';
    import CheckboxOption from '@components/ui/checkbox/CheckboxOption.vue';
    import { computed, ref, watch } from 'vue';

    import {
        backupMode,
        type BackupSelection,
        backupSelection,
        type ImportMode,
    } from '@/app/api/settings/dataManagement';
    import { type MessageKey, t } from '@/i18n';

    import ScopeDialog from './ScopeDialog.vue';

    const props = defineProps<{
        action: 'export' | 'import';
        available: ImportMode;
        open: boolean;
        isLoading: boolean;
    }>();
    const emit = defineEmits<{
        select: [mode: ImportMode];
        close: [];
        closed: [];
    }>();
    const groups = [
        { key: 'settings', children: ['preferences', 'models'] },
        { key: 'toolSettings', children: ['tools', 'mcp', 'browser', 'webSearch', 'computerUse'] },
        { key: 'data', children: ['conversations', 'searchHistory', 'knowledge'] },
    ] as const;
    const expanded = ref<string[]>(groups.map((group) => group.key));
    const available = computed(() => backupSelection(props.available));
    const selected = ref<BackupSelection>(backupSelection(props.available));
    watch(
        () => [props.open, props.available, props.action],
        () => {
            if (props.open) {
                selected.value = backupSelection(props.available);
                expanded.value = groups.map((group) => group.key);
            }
        },
        { immediate: true }
    );
    const scope = computed(() => backupMode(selected.value));
    const exportDescriptions: Partial<Record<keyof BackupSelection, MessageKey>> = {
        models: 'settings.backup.scope.modelsDescription',
        mcp: 'settings.backup.scope.mcpDescription',
        browser: 'settings.backup.scope.browserDescription',
        webSearch: 'settings.backup.scope.webSearchDescription',
        conversations: 'settings.backup.scope.conversationsDescription',
    };

    function description(key: keyof BackupSelection) {
        if (!available.value[key] || !selected.value[key]) return undefined;
        if (props.action === 'import') return t(`settings.backup.scope.${key}Restore`);
        const message = exportDescriptions[key];
        return message ? t(message) : undefined;
    }

    function groupState(children: readonly (keyof BackupSelection)[]): boolean | 'indeterminate' {
        const enabled = children.filter((key) => available.value[key]);
        const checked = enabled.filter((key) => selected.value[key]);
        if (checked.length === 0) return false;
        return checked.length === enabled.length ? true : 'indeterminate';
    }

    function selectChildren(
        children: readonly (keyof BackupSelection)[],
        value: boolean | 'indeterminate'
    ) {
        if (props.isLoading) return;
        for (const key of children) {
            selected.value[key] = available.value[key] && value === true;
        }
    }
</script>

<template>
    <ScopeDialog
        :icon="action === 'export' ? 'download' : 'database'"
        :open="open"
        :dismissible="!isLoading"
        :title="
            t(
                action === 'export'
                    ? 'settings.dataManagement.exportSettings'
                    : 'settings.dataManagement.importSettings'
            )
        "
        :description="t('settings.backup.scope.description')"
        :confirm-label="t(action === 'export' ? 'common.export' : 'common.import')"
        :confirm-disabled="isLoading || !scope"
        :cancel-disabled="isLoading"
        @confirm="!isLoading && scope && emit('select', scope)"
        @close="emit('close')"
        @closed="emit('closed')"
    >
        <Accordion
            v-model="expanded"
            :aria-label="t('settings.backup.scope.description')"
            type="multiple"
            class="space-y-4"
        >
            <AccordionCheckboxGroup
                v-for="group in groups"
                :key="group.key"
                :value="group.key"
                :label="t(`settings.backup.scope.${group.key}`)"
                :checked="groupState(group.children)"
                :disabled="isLoading || !group.children.some((key) => available[key])"
                @update:checked="selectChildren(group.children, $event)"
            >
                <CheckboxOption
                    v-for="key in group.children"
                    :key="key"
                    :label="t(`settings.backup.scope.${key}`)"
                    :description="description(key)"
                    :checked="selected[key]"
                    :disabled="isLoading || !available[key]"
                    @update:checked="selectChildren([key], $event)"
                />
            </AccordionCheckboxGroup>
        </Accordion>
    </ScopeDialog>
</template>
