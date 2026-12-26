<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3. -->
<script setup lang="ts">
    import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';

    import { useMiniappsApi } from '@/app/api/miniapps';
    import { type MiniappInstalledApp } from '@/app/api/miniapps';
    import { type MiniappMode } from '@/app/api/miniapps';
    import { type MiniappPreset, type MiniappPresetSnapshot } from '@/app/api/miniapps';
    import { Button } from '@/components/ui/button';
    import { Input } from '@/components/ui/input';
    import { t } from '@/i18n';
    import { copyJsonObject } from '@/types/miniapp/json';
    const { miniappPresets } = useMiniappsApi();

    const props = defineProps<{
        app: MiniappInstalledApp;
        entryId: string;
        mode: MiniappMode;
        argumentsText: string;
        fixedText: string;
        editable?: boolean;
    }>();
    const emit = defineEmits<{
        'update:argumentsText': [value: string];
        'update:fixedText': [value: string];
    }>();
    const list = shallowRef<MiniappPresetSnapshot | null>(null);
    const expanded = ref(false),
        busy = ref(false),
        failedAction = ref<'load' | 'save' | 'save-new' | null>(null);
    const selected = ref(''),
        name = ref('');
    const matching = computed(
        () =>
            list.value?.record.presets.filter(
                (p) => p.entryId === props.entryId && p.mode === props.mode
            ) ?? []
    );
    let epoch = 0,
        disposed = false;
    watch(
        () => [props.app.record.appId, props.app.record.activeRevision, props.entryId, props.mode],
        () => {
            epoch++;
            list.value = null;
            expanded.value = false;
            busy.value = false;
            failedAction.value = null;
            selected.value = '';
            name.value = '';
        }
    );
    async function load() {
        if (busy.value) return;
        const current = ++epoch;
        expanded.value = true;
        busy.value = true;
        failedAction.value = null;
        try {
            const loaded = await miniappPresets.list(props.app);
            if (!disposed && current === epoch) list.value = loaded;
        } catch {
            if (!disposed && current === epoch) failedAction.value = 'load';
        } finally {
            if (!disposed && current === epoch) busy.value = false;
        }
    }
    function choose(preset: MiniappPreset) {
        if (busy.value || (!props.editable && list.value?.unavailableIds.includes(preset.id)))
            return;
        selected.value = preset.id;
        name.value = preset.name;
        emit('update:argumentsText', JSON.stringify(preset.arguments));
        emit('update:fixedText', JSON.stringify(preset.fixedBindings));
    }
    async function save(asNew = false) {
        if (busy.value || !list.value || !props.editable) return;
        const current = ++epoch;
        busy.value = true;
        failedAction.value = null;
        try {
            const saved = await miniappPresets.save(props.app, list.value, {
                ...(selected.value && !asNew ? { id: selected.value } : {}),
                name: name.value,
                entryId: props.entryId,
                mode: props.mode,
                arguments: copyJsonObject(JSON.parse(props.argumentsText), 'INVALID_PARAMS'),
                fixedBindings: copyJsonObject(JSON.parse(props.fixedText), 'INVALID_PARAMS'),
            });
            if (!disposed && current === epoch) {
                list.value = saved;
                selected.value =
                    saved.record.presets.find(
                        (p) =>
                            p.entryId === props.entryId &&
                            p.mode === props.mode &&
                            p.name === name.value
                    )?.id ?? '';
            }
        } catch {
            if (!disposed && current === epoch) failedAction.value = asNew ? 'save-new' : 'save';
        } finally {
            if (!disposed && current === epoch) busy.value = false;
        }
    }
    onBeforeUnmount(() => {
        disposed = true;
        epoch++;
    });
</script>
<template>
    <div class="space-y-2">
        <Button
            type="button"
            variant="ghost"
            :disabled="busy"
            data-testid="miniapp-presets-toggle"
            @click="expanded ? (expanded = false) : load()"
        >
            {{ t('miniapp.presets.title') }}
        </Button>
        <div v-if="expanded" class="space-y-3">
            <div class="flex flex-wrap gap-2">
                <Button
                    v-for="preset in matching"
                    :key="preset.id"
                    type="button"
                    variant="outline"
                    :disabled="busy || (!editable && list?.unavailableIds.includes(preset.id))"
                    :aria-pressed="selected === preset.id"
                    data-testid="miniapp-preset-choice"
                    @click="choose(preset)"
                >
                    {{ preset.name }}
                    <span v-if="list?.unavailableIds.includes(preset.id)">
                        {{ t('miniapp.presets.unavailable') }}
                    </span>
                </Button>
                <p v-if="list && !matching.length" class="text-sm text-text-secondary">
                    {{ t('miniapp.presets.empty') }}
                </p>
            </div>
            <template v-if="editable && list">
                <Input
                    v-model="name"
                    variant="filled"
                    :disabled="busy"
                    :aria-label="t('miniapp.presets.name')"
                    :placeholder="t('miniapp.presets.name')"
                />
                <div class="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        :disabled="busy || !name.trim()"
                        :failed="failedAction === 'save'"
                        :error-hint="
                            failedAction === 'save' ? t('miniapp.presets.failed') : undefined
                        "
                        data-testid="miniapp-preset-save"
                        @click="save()"
                    >
                        {{ t('miniapp.presets.save') }}
                    </Button>
                    <Button
                        v-if="selected"
                        type="button"
                        variant="ghost"
                        :disabled="busy || !name.trim()"
                        :failed="failedAction === 'save-new'"
                        :error-hint="
                            failedAction === 'save-new' ? t('miniapp.presets.failed') : undefined
                        "
                        @click="save(true)"
                    >
                        {{ t('miniapp.presets.saveNew') }}
                    </Button>
                </div>
            </template>
            <Button
                v-if="failedAction === 'load'"
                type="button"
                variant="ghost"
                :disabled="busy"
                :failed="failedAction === 'load'"
                :error-hint="t('miniapp.presets.failed')"
                @click="load"
            >
                {{ t('settings.miniapps.refresh') }}
            </Button>
        </div>
    </div>
</template>
