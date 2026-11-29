<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import CustomSelect from '@components/CustomSelect.vue';
    import { Input } from '@components/ui/input';
    import { Switch } from '@components/ui/switch';
    import { Tooltip } from '@components/ui/tooltip';
    import { computed, onMounted, onUnmounted, ref } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { type BashShellPreference, useToolSettingsApi } from '@/app/api/settings/tools';
    import { t } from '@/i18n';
    import { detectDesktopPlatform } from '@/utils/platform';

    import type { BashApprovalMode, BashToolConfig } from '../types';
    interface Props {
        modelValue: BashToolConfig;
        disabled?: boolean;
    }

    interface Emits {
        (e: 'update:modelValue', value: BashToolConfig): void;
    }

    const props = defineProps<Props>();
    const emit = defineEmits<Emits>();
    const settings = useToolSettingsApi();
    const platform = detectDesktopPlatform();
    let disposed = false;
    const shellPreference = ref(settings.getBashShellPreference());
    const availableShells = ref<Exclude<BashShellPreference, 'auto'>[]>([]);
    const shellReady = ref(false);
    const savingShell = ref(false);
    const shellError = ref('');
    const effectiveShellPreference = computed(() =>
        shellPreference.value !== 'auto' && availableShells.value.includes(shellPreference.value)
            ? shellPreference.value
            : 'auto'
    );
    const shellOptions = computed(() =>
        (['auto', ...availableShells.value] as const).map((value) => ({
            value,
            label: t(
                `settings.builtInTools.bash.shell.${
                    value === 'bash' && platform === 'windows' ? 'gitBash' : value
                }`
            ),
        }))
    );
    const unsubscribeShell = settings.subscribe(() => {
        if (!disposed && !savingShell.value)
            shellPreference.value = settings.getBashShellPreference();
    });
    onMounted(async () => {
        try {
            const [, available] = await Promise.all([
                settings.initialize(),
                settings.availableBashShells(),
            ]);
            if (disposed) return;
            availableShells.value = available;
            shellPreference.value = settings.getBashShellPreference();
            shellReady.value = true;
        } catch (error) {
            if (disposed) return;
            log.error('[BashToolConfig] Failed to load shell preference:', error);
            shellError.value = t('settings.builtInTools.bash.shellLoadFailed');
        }
    });
    onUnmounted(() => {
        disposed = true;
        unsubscribeShell();
    });

    async function updateShell(value: BashShellPreference) {
        if (disposed || props.disabled || !shellReady.value || savingShell.value) return;
        if (value !== 'auto' && !availableShells.value.includes(value)) return;
        savingShell.value = true;
        shellPreference.value = value;
        shellError.value = '';
        try {
            await settings.updateBashShellPreference(value);
        } catch (error) {
            if (disposed) return;
            log.error('[BashToolConfig] Failed to save shell preference:', error);
            shellError.value = t('settings.builtInTools.bash.shellSaveFailed');
        } finally {
            if (!disposed) {
                shellPreference.value = settings.getBashShellPreference();
                savingShell.value = false;
            }
        }
    }

    const approvalModeOptions: Array<{
        value: BashApprovalMode;
        title: string;
    }> = [
        {
            value: 'high_risk',
            title: t('settings.builtInTools.bash.approvalMode.auto'),
        },
        {
            value: 'always',
            title: t('settings.builtInTools.bash.approvalMode.askEachTime'),
        },
        {
            value: 'never',
            title: t('settings.builtInTools.bash.approvalMode.fullAccess'),
        },
    ];

    function patch(next: Partial<BashToolConfig>) {
        if (disposed || props.disabled) return;
        emit('update:modelValue', {
            ...props.modelValue,
            ...next,
        });
    }

    /**
     * 写入超时上限。
     *
     * 输入框被清空时保持原值：0 在配置里表示“不设超时”，
     * 不能因为删空输入框就意外关闭超时保护。
     */
    function updateTimeoutMs(event: Event) {
        const raw = (event.target as HTMLInputElement).value;
        if (raw === '') {
            return;
        }

        patch({ timeoutMs: Number(raw) });
    }

    async function pickDirectory(defaultPath?: string): Promise<string | null> {
        if (disposed || props.disabled) return null;
        try {
            return await settings.pickBashWorkingDirectory(defaultPath);
        } catch (error) {
            log.error('[BashToolConfig] Failed to pick directory:', error);
            return null;
        }
    }

    function normalizeDirectoryList(directories: string[]): string[] {
        return directories
            .map((value) => value.trim())
            .filter((value, index, items) => value.length > 0 && items.indexOf(value) === index);
    }

    async function addAllowedWorkingDirectory() {
        const selected = await pickDirectory(props.modelValue.defaultWorkingDirectory);
        if (!selected) {
            return;
        }

        patch({
            allowedWorkingDirectories: normalizeDirectoryList([
                ...props.modelValue.allowedWorkingDirectories,
                selected,
            ]),
        });
    }

    function removeAllowedWorkingDirectory(index: number) {
        const next = [...props.modelValue.allowedWorkingDirectories];
        next.splice(index, 1);
        patch({
            allowedWorkingDirectories: normalizeDirectoryList(next),
        });
    }

    async function pickDefaultWorkingDirectory() {
        const selected = await pickDirectory(props.modelValue.defaultWorkingDirectory);
        if (!selected) {
            return;
        }
        patch({ defaultWorkingDirectory: selected });
    }

    async function pickAllowedWorkingDirectory(index: number) {
        const selected = await pickDirectory(
            props.modelValue.allowedWorkingDirectories[index] ||
                props.modelValue.defaultWorkingDirectory
        );
        if (!selected) {
            return;
        }
        const next = [...props.modelValue.allowedWorkingDirectories];
        next[index] = selected;
        patch({
            allowedWorkingDirectories: normalizeDirectoryList(next),
        });
    }
</script>

<template>
    <div class="space-y-5">
        <div class="space-y-5">
            <div class="flex items-start justify-between gap-4">
                <div>
                    <h4 class="text-sm font-semibold text-text-heading">
                        {{ t('settings.builtInTools.bash.executionAndApproval') }}
                    </h4>
                </div>
            </div>

            <div class="mt-4 grid gap-3 md:grid-cols-3">
                <button
                    v-for="option in approvalModeOptions"
                    :key="option.value"
                    type="button"
                    :disabled="disabled"
                    :class="[
                        'rounded-lg border px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                        modelValue.approvalMode === option.value
                            ? 'border-transparent bg-surface-selected shadow-none'
                            : 'border-transparent bg-transparent hover:bg-surface-hover',
                    ]"
                    @click="patch({ approvalMode: option.value })"
                >
                    <p class="text-sm font-semibold text-text-heading">
                        {{ option.title }}
                    </p>
                </button>
            </div>

            <div class="mt-5 space-y-4">
                <div class="space-y-1.5">
                    <label
                        for="bash-default-shell"
                        class="block text-sm font-medium text-text-secondary"
                    >
                        {{ t('settings.builtInTools.bash.defaultShell') }}
                    </label>
                    <CustomSelect
                        id="bash-default-shell"
                        trigger-test-id="bash-default-shell"
                        :model-value="effectiveShellPreference"
                        :options="shellOptions"
                        :disabled="disabled || !shellReady || savingShell"
                        @update:model-value="updateShell"
                    />
                    <p v-if="shellError" role="alert" class="text-sm text-text-danger">
                        {{ shellError }}
                    </p>
                </div>
                <div>
                    <label class="block text-sm font-medium text-text-primary">
                        {{ t('settings.builtInTools.bash.defaultWorkingDirectory') }}
                    </label>
                    <div class="mt-1.5 flex gap-2">
                        <Input
                            variant="filled"
                            :model-value="modelValue.defaultWorkingDirectory"
                            :disabled="disabled"
                            readonly
                            type="text"
                            spellcheck="false"
                            class="flex-1 font-mono disabled:bg-surface-sunken"
                            :placeholder="
                                t('settings.builtInTools.bash.defaultWorkingDirectoryPlaceholder')
                            "
                        />
                        <Tooltip as-child :text="t('settings.builtInTools.bash.chooseDirectory')">
                            <button
                                type="button"
                                :disabled="disabled"
                                class="text-text-tertiary transition-colors hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-60"
                                :aria-label="t('settings.builtInTools.bash.chooseDirectory')"
                                @click="pickDefaultWorkingDirectory"
                            >
                                <AppIcon name="folder-open" class="h-5 w-5" />
                            </button>
                        </Tooltip>
                    </div>
                </div>

                <div>
                    <div class="flex items-center justify-between">
                        <label class="block text-sm font-medium text-text-primary">
                            {{ t('settings.builtInTools.bash.allowedWorkingDirectories') }}
                        </label>
                        <button
                            type="button"
                            :disabled="disabled"
                            class="text-text-tertiary transition-colors hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-60"
                            :aria-label="t('settings.builtInTools.bash.addDirectory')"
                            @click="addAllowedWorkingDirectory"
                        >
                            <AppIcon name="plus" class="h-5 w-5" />
                        </button>
                    </div>

                    <div
                        v-if="modelValue.allowedWorkingDirectories.length > 0"
                        class="mt-2 space-y-2"
                    >
                        <div
                            v-for="(directory, index) in modelValue.allowedWorkingDirectories"
                            :key="index"
                            class="flex gap-2"
                        >
                            <Input
                                variant="filled"
                                :model-value="directory"
                                :disabled="disabled"
                                readonly
                                type="text"
                                spellcheck="false"
                                class="flex-1 px-4 py-2.5 font-mono disabled:bg-surface-sunken"
                                placeholder="D:\\Project\\TouchAI"
                            />
                            <Tooltip
                                as-child
                                :text="t('settings.builtInTools.bash.chooseDirectory')"
                            >
                                <button
                                    type="button"
                                    :disabled="disabled"
                                    class="text-text-tertiary transition-colors hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-60"
                                    :aria-label="t('settings.builtInTools.bash.chooseDirectory')"
                                    @click="pickAllowedWorkingDirectory(index)"
                                >
                                    <AppIcon name="folder-open" class="h-5 w-5" />
                                </button>
                            </Tooltip>
                            <button
                                type="button"
                                :disabled="disabled"
                                class="text-text-tertiary transition-colors hover:text-status-danger disabled:cursor-not-allowed disabled:opacity-60"
                                :aria-label="t('settings.builtInTools.bash.removeDirectory')"
                                @click="removeAllowedWorkingDirectory(index)"
                            >
                                <AppIcon name="x" class="h-5 w-5" />
                            </button>
                        </div>
                    </div>
                    <div
                        v-else
                        class="mt-2 rounded-lg border border-dashed border-border bg-surface-sunken px-4 py-3 text-sm text-text-tertiary"
                    >
                        {{ t('settings.builtInTools.bash.allowAllDirectoriesWhenEmpty') }}
                    </div>
                </div>

                <div>
                    <label class="block text-sm font-medium text-text-primary">
                        {{ t('settings.builtInTools.bash.timeoutMs') }}
                    </label>
                    <Input
                        variant="filled"
                        :model-value="modelValue.timeoutMs"
                        :disabled="disabled"
                        type="number"
                        min="0"
                        max="120000"
                        class="mt-1.5 w-full disabled:bg-surface-sunken"
                        @input="updateTimeoutMs"
                    />
                    <p class="mt-1 text-xs text-text-tertiary">
                        {{ t('settings.builtInTools.bash.timeoutMsHint') }}
                    </p>
                </div>

                <div>
                    <label class="block text-sm font-medium text-text-primary">
                        {{ t('settings.builtInTools.bash.outputLimitChars') }}
                    </label>
                    <Input
                        variant="filled"
                        :model-value="modelValue.maxOutputChars"
                        :disabled="disabled"
                        type="number"
                        min="1000"
                        max="50000"
                        class="mt-1.5 w-full disabled:bg-surface-sunken"
                        @input="
                            patch({
                                maxOutputChars: Number(
                                    ($event.target as HTMLInputElement).value || 0
                                ),
                            })
                        "
                    />
                </div>

                <div>
                    <label class="block font-serif text-sm font-medium text-text-secondary">
                        {{ t('settings.builtInTools.bash.compactOutput') }}
                    </label>
                    <p class="mt-0.5 font-serif text-xs text-text-tertiary">
                        {{ t('settings.builtInTools.bash.compactOutputDescription') }}
                    </p>
                    <Switch
                        size="md"
                        tone="subtle"
                        class="mt-1.5"
                        :model-value="modelValue.compactOutput"
                        :disabled="disabled"
                        @update:model-value="patch({ compactOutput: !modelValue.compactOutput })"
                    />
                </div>
            </div>
        </div>
    </div>
</template>
