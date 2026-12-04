<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->
<script setup lang="ts">
    import AssistantReplyCard from '@components/AssistantReplyCard.vue';
    import { Button } from '@components/ui/button';
    import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { listModelOptions, type ModelOption } from '@/app/api/models/selection';
    import { AppEvent, eventService } from '@/app/api/settings/events';
    import { useSearchWindowApi } from '@/app/api/windows/presentation';
    import { t } from '@/i18n';

    defineProps<{ disabled?: boolean }>();
    const emit = defineEmits<{ retry: []; chooseModel: [] }>();
    const windowApi = useSearchWindowApi();
    const models = ref<ModelOption[]>([]);
    const loaded = ref(false);
    const failure = ref(false);
    const opening = ref(false);
    let revision = 0;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const state = computed(() =>
        models.value.some((model) => model.is_default && model.provider_enabled)
            ? 'ready'
            : models.value.length
              ? 'noDefault'
              : 'empty'
    );

    async function refresh() {
        const request = ++revision;
        try {
            const result = await listModelOptions();
            if (disposed || request !== revision) return;
            models.value = result;
            loaded.value = true;
            failure.value = false;
        } catch (error) {
            if (disposed || request !== revision) return;
            failure.value = true;
            log.error('[ModelSetupCard] Failed to read model configuration:', error);
        }
    }
    async function openSettings(target: 'models' | 'default-model') {
        if (opening.value) return;
        opening.value = true;
        try {
            await windowApi.openSettingsWindow(target);
        } catch (error) {
            failure.value = true;
            log.error('[ModelSetupCard] Failed to open model settings:', error);
        } finally {
            opening.value = false;
        }
    }
    onMounted(async () => {
        window.addEventListener('focus', refresh);
        try {
            const stop = await eventService.on(AppEvent.AI_MODELS_UPDATED, refresh);
            if (disposed) {
                stop();
                return;
            }
            unlisten = stop;
        } catch (error) {
            log.error('[ModelSetupCard] Failed to subscribe model updates:', error);
        }
        await refresh();
    });
    onBeforeUnmount(() => {
        disposed = true;
        revision++;
        unlisten?.();
        window.removeEventListener('focus', refresh);
    });
</script>

<template>
    <div class="mb-4">
        <AssistantReplyCard
            icon="llm"
            :title="
                t(
                    loaded
                        ? `conversation.modelSetup.${state}.title`
                        : 'conversation.modelSetup.loading'
                )
            "
            :description="loaded ? t(`conversation.modelSetup.${state}.description`) : undefined"
        >
            <template v-if="loaded || failure" #actions>
                <Button v-if="!loaded" variant="outline-neutral" @click="refresh">
                    {{ t('common.retry') }}
                </Button>
                <Button
                    v-else-if="state === 'empty'"
                    variant="outline"
                    :disabled="disabled || opening"
                    @click="openSettings('models')"
                >
                    {{ t('settings.ai.addModelTitle') }}
                </Button>
                <template v-else-if="state === 'noDefault'">
                    <Button
                        variant="outline"
                        :disabled="disabled || opening"
                        @click="openSettings('default-model')"
                    >
                        {{ t('conversation.modelSetup.setDefault') }}
                    </Button>
                    <Button
                        variant="outline-neutral"
                        :disabled="disabled"
                        @click="emit('chooseModel')"
                    >
                        {{ t('conversation.modelSetup.chooseModel') }}
                    </Button>
                </template>
                <Button
                    v-else
                    variant="outline-neutral"
                    :disabled="disabled"
                    @click="emit('retry')"
                >
                    {{ t('common.retry') }}
                </Button>
            </template>
        </AssistantReplyCard>
        <p v-if="failure" role="alert" class="mt-2 text-sm text-text-secondary">
            {{ t('conversation.modelSetup.failed') }}
        </p>
    </div>
</template>
