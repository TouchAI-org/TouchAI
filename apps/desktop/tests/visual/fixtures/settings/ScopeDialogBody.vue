<script setup lang="ts">
    import { Accordion, AccordionCheckboxGroup } from '@components/ui/accordion';
    import CheckboxOption from '@components/ui/checkbox/CheckboxOption.vue';
    import { ref } from 'vue';

    import { t } from '@/i18n';
    import ScopeDialog from '@/views/SettingsView/components/DataManagement/components/ScopeDialog.vue';

    const expanded = ref<string[]>(['settings', 'data']);
    const selected = ref({
        preferences: true,
        models: false,
        conversations: false,
        searchHistory: true,
    });
</script>

<template>
    <div class="bg-background p-10">
        <ScopeDialog
            :open="true"
            icon="download"
            :title="t('settings.dataManagement.exportSettings')"
            :description="t('settings.backup.scope.description')"
            :confirm-label="t('common.export')"
            @confirm="() => {}"
            @close="() => {}"
        >
            <Accordion v-model="expanded" type="multiple" class="space-y-4">
                <AccordionCheckboxGroup
                    value="settings"
                    :label="t('settings.backup.scope.settings')"
                    :checked="true"
                >
                    <CheckboxOption
                        label="Preferences"
                        :checked="selected.preferences"
                        @update:checked="selected.preferences = $event === true"
                    />
                    <CheckboxOption
                        label="Models"
                        :checked="selected.models"
                        @update:checked="selected.models = $event === true"
                    />
                </AccordionCheckboxGroup>
                <AccordionCheckboxGroup
                    value="data"
                    :label="t('settings.backup.scope.data')"
                    :checked="selected.conversations && selected.searchHistory"
                >
                    <CheckboxOption
                        :label="t('settings.backup.scope.conversations')"
                        :checked="selected.conversations"
                        @update:checked="selected.conversations = $event === true"
                    />
                    <CheckboxOption
                        :label="t('settings.backup.scope.searchHistory')"
                        :checked="selected.searchHistory"
                        @update:checked="selected.searchHistory = $event === true"
                    />
                </AccordionCheckboxGroup>
            </Accordion>
        </ScopeDialog>
    </div>
</template>
