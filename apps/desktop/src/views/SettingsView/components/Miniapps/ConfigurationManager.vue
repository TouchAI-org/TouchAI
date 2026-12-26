<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3. -->
<script setup lang="ts">
    import CustomSelect from '@components/CustomSelect.vue';
    import { Button } from '@components/ui/button';
    import { Input } from '@components/ui/input';
    import { Switch } from '@components/ui/switch';
    import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';

    import { useMiniappsApi } from '@/app/api/miniapps';
    import { type MiniappConfigurationSnapshot } from '@/app/api/miniapps';
    import { type MiniappInstalledApp } from '@/app/api/miniapps';
    import { t } from '@/i18n';
    import { MiniappContractError } from '@/types/miniapp/errors';
    const { miniappConfiguration } = useMiniappsApi();

    const props = defineProps<{ app: MiniappInstalledApp }>();
    const snapshot = shallowRef<MiniappConfigurationSnapshot>();
    const fields = computed(() =>
        Object.entries(
            props.app.package.manifest.contributes.settings!.schema.properties as Record<
                string,
                Record<string, unknown>
            >
        ).map(([key, schema]) => ({
            key,
            schema,
            title: typeof schema.title === 'string' ? schema.title : key,
            options: Array.isArray(schema.enum)
                ? schema.enum.map((value: unknown) => ({
                      label: String(value),
                      value: JSON.stringify(value),
                  }))
                : [],
        }))
    );
    const inputs = ref<Record<string, string>>({});
    const edited = ref<Record<string, 'set' | 'default'>>({});
    const busy = ref(false);
    const failureAction = ref<'load' | 'save' | null>(null);
    const saved = ref(false);
    let disposed = false;
    function format(key: string, value: unknown): string {
        const field = fields.value.find((field) => field.key === key)!;
        return field.schema.type === 'string' && !field.options.length
            ? String(value ?? '')
            : value === undefined
              ? ''
              : JSON.stringify(value);
    }
    function populate(value: MiniappConfigurationSnapshot) {
        snapshot.value = value;
        const effective = {
            ...props.app.package.manifest.contributes.settings!.defaults,
            ...value.overrides,
        };
        inputs.value = Object.fromEntries(
            fields.value.map(({ key }) => [key, format(key, effective[key])])
        );
        edited.value = {};
    }
    function edit(key: string, value: string) {
        inputs.value[key] = value;
        edited.value[key] = 'set';
        saved.value = false;
    }
    function reset(key: string) {
        inputs.value[key] = format(
            key,
            props.app.package.manifest.contributes.settings!.defaults?.[key]
        );
        edited.value[key] = 'default';
        saved.value = false;
    }
    async function load() {
        if (busy.value || disposed) return;
        busy.value = true;
        failureAction.value = null;
        saved.value = false;
        try {
            const value = await miniappConfiguration.read(props.app);
            if (!disposed) populate(value);
        } catch {
            if (!disposed) {
                failureAction.value = 'load';
            }
        } finally {
            if (!disposed) busy.value = false;
        }
    }
    async function save() {
        if (busy.value || disposed || !snapshot.value) return;
        busy.value = true;
        failureAction.value = null;
        saved.value = false;
        try {
            const overrides = { ...snapshot.value.overrides };
            for (const [key, action] of Object.entries(edited.value)) {
                if (action === 'default') {
                    delete overrides[key];
                    continue;
                }
                const field = fields.value.find((field) => field.key === key)!;
                try {
                    overrides[key] =
                        field.schema.type === 'string' && !field.options.length
                            ? inputs.value[key]
                            : JSON.parse(inputs.value[key]!);
                } catch {
                    throw new MiniappContractError('INVALID_PARAMS', [
                        { path: `/${key}`, reason: 'type' },
                    ]);
                }
            }
            const value = await miniappConfiguration.save(props.app, snapshot.value, overrides);
            if (!disposed) {
                populate(value);
                saved.value = true;
            }
        } catch {
            if (!disposed) failureAction.value = 'save';
        } finally {
            if (!disposed) busy.value = false;
        }
    }
    onMounted(load);
    onBeforeUnmount(() => {
        disposed = true;
    });
</script>

<template>
    <form
        class="space-y-4"
        data-testid="miniapp-configuration-form"
        :aria-busy="busy"
        @submit.prevent="save"
    >
        <p class="text-sm text-text-secondary">{{ t('miniapp.configuration.public') }}</p>
        <template v-if="snapshot">
            <div v-for="field in fields" :key="field.key" class="space-y-2">
                <p class="text-sm font-medium text-text-primary">{{ field.title }}</p>
                <CustomSelect
                    v-if="field.options.length"
                    :model-value="inputs[field.key] ?? ''"
                    :options="field.options"
                    :aria-label="field.title"
                    :disabled="busy"
                    protect-option-text
                    @update:model-value="edit(field.key, String($event))"
                />
                <Switch
                    v-else-if="field.schema.type === 'boolean'"
                    :model-value="inputs[field.key] === 'true'"
                    :aria-label="field.title"
                    :disabled="busy"
                    @update:model-value="edit(field.key, JSON.stringify($event))"
                />
                <Input
                    v-else
                    :model-value="inputs[field.key]"
                    :aria-label="field.title"
                    :disabled="busy"
                    variant="filled"
                    :maxlength="262144"
                    :spellcheck="false"
                    @update:model-value="edit(field.key, $event)"
                />
                <Button
                    type="button"
                    variant="ghost"
                    :disabled="busy"
                    data-testid="miniapp-configuration-default"
                    @click="reset(field.key)"
                >
                    {{ t('miniapp.configuration.default') }}
                </Button>
            </div>
        </template>
        <p v-if="saved" role="status" class="text-sm text-text-secondary">
            {{ t('miniapp.configuration.saved') }}
        </p>
        <div class="flex flex-wrap gap-2">
            <Button
                type="submit"
                variant="outline"
                :disabled="busy || !snapshot"
                :failed="failureAction === 'save'"
                :error-hint="
                    failureAction === 'save' ? t('miniapp.configuration.failed') : undefined
                "
                data-testid="miniapp-configuration-save"
            >
                {{ t('miniapp.configuration.save') }}
            </Button>
            <Button
                type="button"
                variant="ghost"
                :disabled="busy"
                :failed="failureAction === 'load'"
                :error-hint="
                    failureAction === 'load' ? t('miniapp.configuration.failed') : undefined
                "
                data-testid="miniapp-configuration-reload"
                @click="load"
            >
                {{ t('miniapp.configuration.reload') }}
            </Button>
        </div>
    </form>
</template>
