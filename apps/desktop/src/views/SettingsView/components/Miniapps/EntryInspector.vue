<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3. -->

<script setup lang="ts">
    import CustomSelect from '@components/CustomSelect.vue';
    import MiniappPresetPicker from '@components/MiniappPresetPicker.vue';
    import { Button } from '@components/ui/button';
    import { Input } from '@components/ui/input';
    import { ScrollFade } from '@components/ui/scroll-fade';
    import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { useMiniappsApi } from '@/app/api/miniapps';
    import { type MiniappInstalledApp } from '@/app/api/miniapps';
    import { MINIAPP_MODES } from '@/app/api/miniapps';
    import { type MiniappPackage } from '@/app/api/miniapps';
    import { miniappThemeSource } from '@/components/miniapps/runtimeTheme';
    import { t } from '@/i18n';
    import { MiniappContractError } from '@/types/miniapp/errors';
    const { miniappConversations, miniappPackages, miniappRuntime } = useMiniappsApi();

    const props = defineProps<{
        item: MiniappPackage;
        entryId: string;
        installedApp?: MiniappInstalledApp;
    }>();
    const emit = defineEmits<{ close: [] }>();
    const entry = computed(
        () => props.item.manifest.contributes.entries.find((entry) => entry.id === props.entryId)!
    );
    const mode = ref(entry.value.defaultMode);
    const options = computed(() =>
        MINIAPP_MODES.filter((mode) => entry.value.modes[mode]).map((value) => ({
            value,
            label: t(`settings.miniapps.mode.${value}`),
        }))
    );
    const argumentsText = ref('{}');
    const fixedText = ref('{}');
    const busy = ref(false);
    const failure = ref('');
    const failureAction = ref<'validate' | 'open' | 'targets' | 'insert' | null>(null);
    const prepared = shallowRef<Awaited<ReturnType<typeof miniappPackages.prepare>> | null>(null);
    let generation = 0;
    let disposed = false;
    const targets = ref<{ value: string; label: string }[]>([]);
    const targetsLoaded = ref(false);
    const conversation = ref('');
    const inserted = ref(false);
    let invocationId = crypto.randomUUID();

    const failureKeys = {
        INVALID_PARAMS: 'settings.miniapps.check.invalidParams',
        FIXED_PARAM: 'settings.miniapps.check.fixedParam',
        STALE_RESULT: 'settings.miniapps.check.stale',
        MODE_UNSUPPORTED: 'settings.miniapps.check.unsupported',
        RUNTIME_UNSUPPORTED: 'settings.miniapps.runtime.unsupported',
        RUNTIME_UNAVAILABLE: 'settings.miniapps.runtime.failed',
        APP_DISABLED: 'settings.miniapps.runtime.disabled',
    } as const;
    const failureMessage = computed(() =>
        t(
            Object.prototype.hasOwnProperty.call(failureKeys, failure.value)
                ? failureKeys[failure.value as keyof typeof failureKeys]
                : 'settings.miniapps.check.failed'
        )
    );

    watch(
        [mode, argumentsText, fixedText],
        () => {
            generation += 1;
            prepared.value = null;
            failure.value = '';
            failureAction.value = null;
            inserted.value = false;
            invocationId = crypto.randomUUID();
        },
        { flush: 'sync' }
    );
    watch(
        conversation,
        () => {
            generation += 1;
            failure.value = '';
            failureAction.value = null;
            inserted.value = false;
            invocationId = crypto.randomUUID();
        },
        { flush: 'sync' }
    );

    function parse(value: string): unknown {
        try {
            return JSON.parse(value);
        } catch {
            throw new MiniappContractError('INVALID_PARAMS');
        }
    }

    async function validate() {
        if (busy.value || disposed) return;
        const current = ++generation;
        busy.value = true;
        failure.value = '';
        failureAction.value = null;
        prepared.value = null;
        try {
            const result = await miniappPackages.prepare(
                props.item,
                props.entryId,
                mode.value,
                parse(argumentsText.value),
                parse(fixedText.value)
            );
            if (!disposed && current === generation) prepared.value = result;
        } catch (error) {
            if (!disposed && current === generation) {
                failure.value =
                    error instanceof MiniappContractError
                        ? error.code
                        : typeof error === 'string'
                          ? error
                          : 'FAILED';
                failureAction.value = 'validate';
                log.warn('[MiniappEntryInspector] Validation failed', failure.value);
            }
        } finally {
            if (!disposed) busy.value = false;
        }
    }
    async function open() {
        if (busy.value || disposed || !props.installedApp || !prepared.value) return;
        busy.value = true;
        failure.value = '';
        failureAction.value = null;
        try {
            await miniappRuntime.openWindow(
                props.installedApp,
                props.entryId,
                mode.value,
                parse(argumentsText.value),
                parse(fixedText.value),
                miniappThemeSource.read()
            );
        } catch (error) {
            if (!disposed) {
                failure.value =
                    error instanceof MiniappContractError
                        ? error.code
                        : typeof error === 'string'
                          ? error
                          : 'FAILED';
                failureAction.value = 'open';
                log.warn('[MiniappEntryInspector] Open failed', failure.value);
            }
        } finally {
            if (!disposed) busy.value = false;
        }
    }

    async function chooseConversation() {
        if (busy.value || disposed) return;
        busy.value = true;
        failure.value = '';
        failureAction.value = null;
        try {
            const sessions = await miniappConversations.targets();
            if (!disposed) {
                targets.value = sessions.map((session) => ({
                    value: String(session.id),
                    label: session.title,
                }));
                targetsLoaded.value = true;
                if (!targets.value.some((target) => target.value === conversation.value))
                    conversation.value = '';
            }
        } catch {
            if (!disposed) {
                failure.value = 'FAILED';
                failureAction.value = 'targets';
                log.warn('[MiniappEntryInspector] Conversation list failed');
            }
        } finally {
            if (!disposed) busy.value = false;
        }
    }
    async function insert() {
        if (busy.value || disposed || !props.installedApp || !prepared.value || !conversation.value)
            return;
        const current = generation;
        busy.value = true;
        failure.value = '';
        failureAction.value = null;
        try {
            await miniappConversations.insert(
                props.installedApp,
                props.entryId,
                Number(conversation.value),
                parse(argumentsText.value),
                parse(fixedText.value),
                invocationId
            );
            if (!disposed && current === generation) inserted.value = true;
        } catch {
            if (!disposed && current === generation) {
                failure.value = 'FAILED';
                failureAction.value = 'insert';
                log.warn('[MiniappEntryInspector] Conversation insert failed');
            }
        } finally {
            if (!disposed) busy.value = false;
        }
    }

    onBeforeUnmount(() => {
        disposed = true;
        generation += 1;
    });
</script>

<template>
    <form
        class="mt-4 space-y-4 rounded-card border border-border-subtle p-4"
        @submit.prevent="validate"
    >
        <CustomSelect
            v-model="mode"
            :options="options"
            :aria-label="t('settings.miniapps.check.mode')"
        />
        <label class="block space-y-2">
            <span class="text-sm text-text-secondary">
                {{ t('settings.miniapps.check.arguments') }}
            </span>
            <Input
                v-model="argumentsText"
                variant="filled"
                :maxlength="262144"
                :spellcheck="false"
                :aria-label="t('settings.miniapps.check.arguments')"
            />
        </label>
        <label class="block space-y-2">
            <span class="text-sm text-text-secondary">
                {{ t('settings.miniapps.check.fixed') }}
            </span>
            <Input
                v-model="fixedText"
                variant="filled"
                :maxlength="262144"
                :spellcheck="false"
                :aria-label="t('settings.miniapps.check.fixed')"
            />
        </label>
        <MiniappPresetPicker
            v-if="installedApp"
            v-model:arguments-text="argumentsText"
            v-model:fixed-text="fixedText"
            :app="installedApp"
            :entry-id="entryId"
            :mode="mode"
            editable
        />
        <div v-if="prepared" class="space-y-2">
            <p role="status" class="text-sm text-text-primary">
                {{ t('settings.miniapps.check.valid') }}
            </p>
            <ScrollFade
                as="pre"
                tabindex="0"
                data-testid="miniapp-resolved-parameters"
                class="max-h-40 overflow-x-auto rounded-control bg-surface-sunken p-3 font-mono text-xs text-text-secondary"
            >
                {{ JSON.stringify(prepared.parameters, null, 2) }}
            </ScrollFade>
        </div>
        <div class="flex flex-wrap gap-2">
            <template v-if="installedApp?.record.enabled && mode === 'conversation_app'">
                <Button
                    type="button"
                    variant="outline"
                    :disabled="busy"
                    :failed="failureAction === 'targets'"
                    :error-hint="failureAction === 'targets' ? failureMessage : undefined"
                    @click="chooseConversation"
                >
                    {{ t('miniapp.conversation.choose') }}
                </Button>
                <CustomSelect
                    v-if="targets.length"
                    v-model="conversation"
                    :options="targets"
                    :disabled="busy"
                    :placeholder="t('miniapp.conversation.choose')"
                    :aria-label="t('miniapp.conversation.choose')"
                />
                <p v-else-if="targetsLoaded" role="status" class="text-sm text-text-secondary">
                    {{ t('miniapp.conversation.empty') }}
                </p>
                <Button
                    v-if="conversation && prepared"
                    type="button"
                    variant="outline"
                    :disabled="busy || inserted"
                    :failed="failureAction === 'insert'"
                    :error-hint="failureAction === 'insert' ? failureMessage : undefined"
                    data-testid="miniapp-insert-conversation"
                    @click="insert"
                >
                    {{ t('miniapp.conversation.insert') }}
                </Button>
                <p v-if="inserted" role="status" class="text-sm text-text-secondary">
                    {{ t('miniapp.conversation.inserted') }}
                </p>
            </template>
            <Button
                v-if="installedApp?.record.enabled && prepared && mode !== 'conversation_app'"
                type="button"
                variant="outline"
                :disabled="busy"
                :failed="failureAction === 'open'"
                :error-hint="failureAction === 'open' ? failureMessage : undefined"
                data-testid="miniapp-open-window"
                @click="open"
            >
                {{ t('settings.miniapps.runtime.open') }}
            </Button>
            <Button
                type="submit"
                variant="outline"
                :disabled="busy"
                :failed="failureAction === 'validate'"
                :error-hint="failureAction === 'validate' ? failureMessage : undefined"
                data-testid="miniapp-validate-entry"
            >
                {{ t('settings.miniapps.check.validate') }}
            </Button>
            <Button type="button" variant="ghost" @click="emit('close')">
                {{ t('settings.miniapps.check.close') }}
            </Button>
        </div>
    </form>
</template>
