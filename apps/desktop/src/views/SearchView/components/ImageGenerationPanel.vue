<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Button } from '@components/ui/button';
    import { Input } from '@components/ui/input';
    import { onMounted, onScopeDispose, ref, shallowRef } from 'vue';

    import { AiError, AiErrorCode } from '@/app/api/agent/errors';
    import { type ModelAssetReference, useModelOperations } from '@/app/api/models/operations';
    import { useSearchWindowApi } from '@/app/api/windows/presentation';
    import { t } from '@/i18n';

    import GeneratedImage from './GeneratedImage.vue';

    const emit = defineEmits<{ close: [] }>();
    const operations = useModelOperations();
    const search = useSearchWindowApi();
    const prompt = ref('');
    const input = ref<InstanceType<typeof Input>>();
    const images = shallowRef<ModelAssetReference[]>([]);
    const active = shallowRef<AbortController>();
    const error = ref('');
    const needsModel = ref(false);
    const cancelled = ref(false);
    function cancel() {
        active.value?.abort();
        active.value = undefined;
        cancelled.value = true;
    }
    onMounted(() => input.value?.focus());
    onScopeDispose(cancel);
    function escape(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        event.stopPropagation();
        if (active.value) cancel();
        else emit('close');
    }
    async function generate() {
        const text = prompt.value.trim();
        if (!text || active.value) return;
        const controller = new AbortController();
        active.value = controller;
        cancelled.value = needsModel.value = false;
        error.value = '';
        try {
            const result = await operations.image({ prompt: text, signal: controller.signal });
            if (!controller.signal.aborted) images.value = result.images;
        } catch (cause) {
            if (controller.signal.aborted) return;
            const code =
                cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
            needsModel.value =
                code === AiErrorCode.INVALID_CONFIG || code === AiErrorCode.UNSUPPORTED_OPERATION;
            error.value = needsModel.value
                ? t('imageGeneration.missingModel')
                : Object.values(AiErrorCode).includes(code as AiErrorCode)
                  ? new AiError(code as AiErrorCode).getDisplayMessage()
                  : t('imageGeneration.failed');
        } finally {
            if (active.value === controller) active.value = undefined;
        }
    }
</script>

<template>
    <section
        data-image-controls
        data-testid="image-generation"
        :aria-label="t('modelPurpose.image')"
        class="custom-scrollbar-thin grid max-h-96 min-w-0 gap-3 overflow-y-auto px-4 py-3"
        @keydown.esc="escape"
    >
        <div class="flex items-center justify-between gap-2">
            <h2 class="text-reading font-medium text-text-primary">
                {{ t('modelPurpose.image') }}
            </h2>
            <Button
                variant="ghost-neutral"
                :aria-label="t('imageGeneration.close')"
                @click="emit('close')"
            >
                <AppIcon name="close" class="size-4" />
            </Button>
        </div>
        <form class="flex min-w-0 flex-wrap items-center gap-2" @submit.prevent="generate">
            <Input
                ref="input"
                v-model="prompt"
                variant="filled"
                class="min-w-0 flex-1"
                :aria-label="t('imageGeneration.prompt')"
                :placeholder="t('imageGeneration.prompt')"
                :readonly="!!active"
            />
            <Button
                v-if="active"
                data-testid="cancel-generation"
                variant="outline-neutral"
                @click="cancel"
            >
                {{ t('common.cancel') }}
            </Button>
            <Button v-else type="submit" variant="strong" :disabled="!prompt.trim()">
                {{ t('imageGeneration.open') }}
            </Button>
        </form>
        <span v-if="active || cancelled" role="status" class="text-sm text-text-secondary">
            {{ t(active ? 'imageGeneration.running' : 'common.requestCancelled') }}
        </span>
        <div
            v-if="error"
            role="alert"
            class="flex flex-wrap items-center gap-2 text-sm text-text-danger"
        >
            {{ error }}
            <Button
                v-if="needsModel"
                variant="outline-neutral"
                @click="search.openSettingsWindow()"
            >
                {{ t('common.settings') }}
            </Button>
        </div>
        <GeneratedImage v-for="asset in images" :key="asset.name" :asset="asset" />
    </section>
</template>
