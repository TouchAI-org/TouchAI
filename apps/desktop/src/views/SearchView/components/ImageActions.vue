<script setup lang="ts">
    import { computed, inject, shallowRef } from 'vue';

    import { type ModelAssetReference, useModelOperations } from '@/app/api/models/operations';
    import ActionButton from '@/components/ActionButton.vue';
    import { CopyButton } from '@/components/ui/copy-button';
    import { t } from '@/i18n';

    import { generatedImageActions } from '../composables/generatedImageActions';
    import { imageComposerKey } from '../composables/imageComposer';

    /*
     * One presentation for every generated image, whether it sits alone or in a
     * grid: the resolution and the actions live in scrims over the image, so the
     * message never needs a second, below-the-image action row. Editing opens on the
     * enlarged preview instead of a dialog, so this only asks for it.
     */
    const props = withDefaults(
        defineProps<{
            asset: ModelAssetReference;
            resolution?: string;
        }>(),
        { resolution: '' }
    );
    const emit = defineEmits<{ edit: [] }>();
    const operations = useModelOperations();
    const composer = inject(imageComposerKey, null);
    const copyingKey = shallowRef<string>();
    const actions = computed(() => generatedImageActions(operations, props.asset));

    async function copy() {
        const key = props.asset.key;
        copyingKey.value = key;
        try {
            const copied = await actions.value.copy();
            return copied && props.asset.key === key;
        } finally {
            copyingKey.value = undefined;
        }
    }
</script>

<template>
    <div data-image-overlay-toolbar class="pointer-events-none absolute inset-0 z-10">
        <div data-image-overlay-scrim="top" class="absolute inset-x-0 top-0 h-12">
            <span
                v-if="resolution"
                data-image-resolution
                class="pointer-events-none absolute top-2.5 right-3 font-mono text-caption text-text-inverse/80 tabular-nums"
            >
                {{ resolution }}
            </span>
        </div>
        <div data-image-overlay-scrim="bottom" class="absolute inset-x-0 bottom-0 h-16">
            <div
                data-image-overlay-actions
                class="pointer-events-auto absolute inset-x-0 bottom-0 flex items-center justify-around gap-1 px-2 pb-2"
            >
                <CopyButton
                    :key="copyingKey ?? asset.key"
                    appearance="overlay"
                    :copy="copy"
                    :copy-label="t('imageEdit.copy')"
                    :copied-label="t('common.copied')"
                    icon-class="size-3.5"
                />
                <ActionButton
                    icon="download"
                    appearance="overlay"
                    :handler="actions.save"
                    :aria-label="t('imageEdit.export')"
                />
                <ActionButton
                    v-if="composer?.controls.value?.edit"
                    icon="image"
                    appearance="overlay"
                    :handler="() => composer?.reference(asset)"
                    :aria-label="t('imageEdit.useReference')"
                />
                <ActionButton
                    v-if="composer?.controls.value?.mask || composer?.controls.value?.edit"
                    icon="edit"
                    appearance="overlay"
                    :handler="() => emit('edit')"
                    :aria-label="t('imageEdit.title')"
                />
            </div>
        </div>
    </div>
</template>

<style scoped>
    [data-image-overlay-scrim='top'] {
        background: linear-gradient(to bottom, var(--color-image-thumbnail-overlay), transparent);
    }

    [data-image-overlay-scrim='bottom'] {
        background: linear-gradient(to top, var(--color-image-thumbnail-overlay), transparent);
    }
</style>
