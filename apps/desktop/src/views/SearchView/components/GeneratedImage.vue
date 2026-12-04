<script setup lang="ts">
    import { Button } from '@components/ui/button';
    import { type ObjectDirective, onScopeDispose, ref, watch } from 'vue';

    import { type ModelAssetReference, useModelOperations } from '@/app/api/models/operations';
    import { t } from '@/i18n';

    const props = defineProps<{ asset: ModelAssetReference }>();
    const operations = useModelOperations();
    const src = ref('');
    const missing = ref(false);
    const expanded = ref(false);
    const saving = ref(false);
    const saveFailed = ref(false);
    const attempt = ref(0);
    const vReleaseSource: ObjectDirective<HTMLImageElement> = {
        beforeUnmount(image) {
            // WebKit can retain the original resource on detached image elements.
            image.removeAttribute('src');
        },
    };
    let current = 0;
    onScopeDispose(() => {
        current++;
    });
    // Streaming can publish a fresh projection of the same occurrence on each text update.
    watch(
        [() => props.asset.key, () => props.asset.name, attempt],
        async () => {
            const revision = ++current;
            src.value = '';
            missing.value = expanded.value = saving.value = saveFailed.value = false;
            try {
                const url = await operations.preview(props.asset);
                if (revision === current) src.value = url;
            } catch {
                if (revision === current) missing.value = true;
            }
        },
        { immediate: true }
    );
    async function save() {
        if (saving.value) return;
        const revision = current;
        saving.value = true;
        saveFailed.value = false;
        try {
            await operations.saveOriginal(props.asset);
        } catch {
            if (revision === current) saveFailed.value = true;
        } finally {
            if (revision === current) saving.value = false;
        }
    }
</script>

<template>
    <figure class="grid min-w-0 justify-items-start gap-2" data-image-controls>
        <template v-if="missing">
            <span role="status" class="text-sm text-text-secondary">
                {{ t('imageGeneration.unavailable') }}
            </span>
            <Button variant="outline-neutral" @click="attempt++">{{ t('common.retry') }}</Button>
        </template>
        <template v-else-if="src">
            <Button
                variant="ghost"
                :aria-label="t(expanded ? 'imageGeneration.reduce' : 'imageGeneration.enlarge')"
                :aria-expanded="expanded"
                class="h-auto max-w-full overflow-hidden p-0 focus-visible:ring-2 focus-visible:ring-focus"
                @click="expanded = !expanded"
            >
                <img
                    v-release-source
                    :src="src"
                    :alt="t('imageGeneration.original')"
                    :class="expanded ? 'max-h-none' : 'max-h-36'"
                    class="block max-w-full rounded-md object-contain"
                    loading="lazy"
                    decoding="async"
                    @error="missing = true"
                />
            </Button>
            <Button
                data-testid="save-original"
                variant="outline-neutral"
                :disabled="saving"
                @click="save"
            >
                {{ t('imageGeneration.save') }}
            </Button>
            <span v-if="saveFailed" role="alert" class="text-sm text-text-danger">
                {{ t('imageGeneration.saveFailed') }}
            </span>
        </template>
        <span v-else role="status" class="text-sm text-text-secondary">
            {{ t('common.loading') }}
        </span>
    </figure>
</template>
