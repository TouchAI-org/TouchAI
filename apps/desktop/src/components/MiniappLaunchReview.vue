<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3. -->
<script setup lang="ts">
    import CustomSelect from '@components/CustomSelect.vue';
    import MiniappPresetPicker from '@components/MiniappPresetPicker.vue';
    import { Button } from '@components/ui/button';
    import { Input } from '@components/ui/input';
    import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

    import { useMiniappsApi } from '@/app/api/miniapps';
    import { type MiniappLaunchReview, type MiniappLaunchSelection } from '@/app/api/miniapps';
    import { type MiniappPermission } from '@/app/api/miniapps';
    import { createMiniappParameterResolver } from '@/app/api/miniapps';
    import { useSearchWindowApi } from '@/app/api/windows/presentation';
    import { t } from '@/i18n';
    const { miniappConversations } = useMiniappsApi();
    const searchWindow = useSearchWindowApi();

    const props = defineProps<{ request: MiniappLaunchReview }>();
    const emit = defineEmits<{ resolve: [selection: MiniappLaunchSelection | null] }>();
    const form = ref<HTMLFormElement | null>(null);
    const argumentsText = ref(JSON.stringify(props.request.initialSelection?.arguments ?? {})),
        fixedText = ref(JSON.stringify(props.request.initialSelection?.fixedBindings ?? {}));
    const conversation = ref(props.request.invocation.conversationId?.toString() ?? '');
    const targets = ref<{ value: string; label: string }[]>([]);
    const loaded = ref(false),
        failureAction = ref<'targets' | 'submit' | 'permissions' | null>(null),
        busy = ref(false);
    let disposed = false;
    let reviewGeneration = 0;
    const entry = computed(
        () =>
            props.request.app.package.manifest.contributes.entries.find(
                (entry) => entry.id === props.request.target.entryId
            )!
    );
    const needsConversation = computed(
        () =>
            props.request.target.mode === 'conversation_app' &&
            props.request.invocation.conversationId === undefined
    );
    async function loadTargets() {
        const generation = reviewGeneration;
        busy.value = true;
        failureAction.value = null;
        try {
            const result = await miniappConversations.targets();
            if (!disposed && generation === reviewGeneration) {
                targets.value = result.map((session) => ({
                    value: String(session.id),
                    label: session.title,
                }));
                loaded.value = true;
            }
        } catch {
            if (!disposed && generation === reviewGeneration) failureAction.value = 'targets';
        } finally {
            if (!disposed && generation === reviewGeneration) busy.value = false;
        }
    }
    function submit() {
        if (busy.value || props.request.missingPermissions.length || props.request.signal.aborted)
            return;
        failureAction.value = null;
        try {
            const args = JSON.parse(argumentsText.value),
                fixed = JSON.parse(fixedText.value);
            createMiniappParameterResolver(
                entry.value.parameters ?? {
                    schema: { type: 'object', properties: {}, additionalProperties: false },
                }
            )(args, fixed);
            if (
                needsConversation.value &&
                !targets.value.some((target) => target.value === conversation.value)
            )
                throw new Error('CONVERSATION_REQUIRED');
            emit('resolve', {
                arguments: args,
                fixedBindings: fixed,
                conversationId: conversation.value ? Number(conversation.value) : undefined,
            });
        } catch {
            failureAction.value = 'submit';
        }
    }
    async function reviewPermissions() {
        const generation = reviewGeneration;
        try {
            failureAction.value = null;
            await searchWindow.openSettingsWindow();
            if (!disposed && generation === reviewGeneration) emit('resolve', null);
        } catch {
            if (!disposed && generation === reviewGeneration) failureAction.value = 'permissions';
        }
    }
    watch(
        () => props.request,
        (request) => {
            reviewGeneration++;
            argumentsText.value = JSON.stringify(request.initialSelection?.arguments ?? {});
            fixedText.value = JSON.stringify(request.initialSelection?.fixedBindings ?? {});
            conversation.value = request.invocation.conversationId?.toString() ?? '';
            targets.value = [];
            loaded.value = busy.value = false;
            failureAction.value = null;
            if (needsConversation.value) void loadTargets();
        },
        { immediate: true }
    );
    onMounted(() => {
        form.value
            ?.querySelector<HTMLElement>(
                'input:not(:disabled), button:not(:disabled), [tabindex="0"]'
            )
            ?.focus({ preventScroll: true });
    });
    onBeforeUnmount(() => {
        disposed = true;
    });
</script>

<template>
    <form
        ref="form"
        class="space-y-3 border-t border-border-subtle p-4"
        data-testid="miniapp-launch-review"
        @submit.prevent="submit"
        @keydown.esc.stop.prevent="emit('resolve', null)"
        @keydown.enter.stop
        @paste.stop
    >
        <h2 class="text-sm font-medium text-text-primary">{{ entry.title }}</h2>
        <template v-if="request.missingPermissions.length">
            <p class="text-sm text-text-secondary">{{ t('miniapp.launch.permissions') }}</p>
            <ul class="space-y-1 text-sm text-text-secondary">
                <li v-for="permission in request.missingPermissions" :key="permission">
                    {{ t(`settings.miniapps.permission.${permission as MiniappPermission}`) }}
                </li>
            </ul>
            <Button
                type="button"
                variant="outline"
                :failed="failureAction === 'permissions'"
                :error-hint="
                    failureAction === 'permissions'
                        ? t('settings.miniapps.runtime.failed')
                        : undefined
                "
                @click="reviewPermissions"
            >
                {{ t('miniapp.launch.openSettings') }}
            </Button>
        </template>
        <template v-else>
            <template v-if="entry.parameters">
                <Input
                    v-model="argumentsText"
                    variant="filled"
                    :maxlength="262144"
                    :aria-label="t('settings.miniapps.check.arguments')"
                    :placeholder="t('settings.miniapps.check.arguments')"
                />
                <Input
                    v-model="fixedText"
                    variant="filled"
                    :maxlength="262144"
                    :aria-label="t('settings.miniapps.check.fixed')"
                    :placeholder="t('settings.miniapps.check.fixed')"
                />
                <details>
                    <summary class="cursor-pointer text-sm text-text-secondary">
                        {{ t('miniapp.launch.parameterSchema') }}
                    </summary>
                    <pre class="max-h-40 overflow-auto text-xs text-text-secondary">{{
                        JSON.stringify(entry.parameters.schema, null, 2)
                    }}</pre>
                </details>
                <MiniappPresetPicker
                    v-model:arguments-text="argumentsText"
                    v-model:fixed-text="fixedText"
                    :app="request.app"
                    :entry-id="entry.id"
                    :mode="request.target.mode"
                />
            </template>
            <template v-if="needsConversation">
                <CustomSelect
                    v-if="targets.length"
                    v-model="conversation"
                    :options="targets"
                    :disabled="busy"
                    :placeholder="t('miniapp.conversation.choose')"
                    :aria-label="t('miniapp.conversation.choose')"
                />
                <p v-else-if="loaded" role="status" class="text-sm text-text-secondary">
                    {{ t('miniapp.conversation.empty') }}
                </p>
                <Button
                    type="button"
                    variant="ghost"
                    :disabled="busy"
                    :failed="failureAction === 'targets'"
                    :error-hint="
                        failureAction === 'targets'
                            ? t('miniapp.conversation.unavailable')
                            : undefined
                    "
                    @click="loadTargets"
                >
                    {{ t('settings.miniapps.refresh') }}
                </Button>
            </template>
        </template>
        <div class="flex justify-end gap-2">
            <Button type="button" variant="ghost" @click="emit('resolve', null)">
                {{ t('miniapp.launch.cancel') }}
            </Button>
            <Button
                v-if="!request.missingPermissions.length"
                type="submit"
                variant="outline"
                :disabled="busy || (needsConversation && !conversation)"
                :failed="failureAction === 'submit'"
                :error-hint="
                    failureAction === 'submit'
                        ? t('settings.miniapps.check.invalidParams')
                        : undefined
                "
            >
                {{
                    t(
                        request.target.mode === 'conversation_app'
                            ? 'miniapp.conversation.insert'
                            : 'settings.miniapps.runtime.open'
                    )
                }}
            </Button>
        </div>
    </form>
</template>
