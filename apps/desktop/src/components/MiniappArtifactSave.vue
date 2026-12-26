<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3. -->
<script setup lang="ts">
    import { Button } from '@components/ui/button';
    import { Input } from '@components/ui/input';
    import { onBeforeUnmount, ref, shallowRef, watch } from 'vue';

    import { MINIAPP_MODES, type MiniappMode } from '@/app/api/miniapps';
    import { useMiniappsApi } from '@/app/api/miniapps';
    import { useSearchWindowApi } from '@/app/api/windows/presentation';
    import { saveArtifactMiniappDraft } from '@/components/miniapps/artifact';
    import { t } from '@/i18n';

    const { miniappDrafts } = useMiniappsApi();
    const searchWindow = useSearchWindowApi();

    const props = defineProps<{ html: string; title?: string }>();
    const editing = ref(false);
    const name = ref(props.title ?? t('miniapp.editor.newName'));
    const mode = ref<MiniappMode>('standalone_tool');
    const busy = ref(false);
    const saved = ref(false);
    const failed = ref(false);
    const pendingDraft = shallowRef<Awaited<ReturnType<typeof saveArtifactMiniappDraft>> | null>(
        null
    );
    let epoch = 0;
    let disposed = false;

    async function save() {
        if (busy.value || saved.value || !name.value.trim()) return;
        const started = epoch;
        busy.value = true;
        failed.value = false;
        try {
            const draft =
                pendingDraft.value ??
                (await saveArtifactMiniappDraft(props.html, name.value, mode.value, miniappDrafts));
            if (disposed || started !== epoch) return;
            pendingDraft.value = draft;
            await miniappDrafts.publish(draft);
            if (disposed || started !== epoch) return;
            editing.value = false;
            saved.value = true;
        } catch {
            if (!disposed && started === epoch) failed.value = true;
        } finally {
            if (!disposed) busy.value = false;
        }
    }
    async function openSettings() {
        failed.value = false;
        try {
            await searchWindow.openSettingsWindow();
        } catch {
            if (!disposed) failed.value = true;
        }
    }
    watch(
        () => [props.html, props.title],
        () => {
            epoch++;
            editing.value = false;
            saved.value = false;
            failed.value = false;
            name.value = props.title ?? t('miniapp.editor.newName');
            pendingDraft.value = null;
        }
    );
    watch([name, mode], () => {
        pendingDraft.value = null;
    });
    onBeforeUnmount(() => {
        disposed = true;
    });
</script>

<template>
    <div class="mt-2 space-y-2">
        <template v-if="saved">
            <p role="status" class="text-xs text-text-secondary">
                {{ t('miniapp.artifact.saved') }}
            </p>
            <Button
                variant="reply"
                :failed="failed"
                :error-hint="failed ? t('miniapp.editor.failed') : undefined"
                @click="openSettings"
            >
                {{ t('miniapp.launch.openSettings') }}
            </Button>
        </template>
        <form
            v-else-if="editing"
            class="space-y-3 rounded-card border border-border-subtle p-3"
            @submit.prevent="save"
        >
            <Input
                v-model="name"
                :disabled="busy"
                :maxlength="160"
                variant="filled"
                :aria-label="t('miniapp.manage.name')"
            />
            <div
                class="flex flex-wrap gap-2"
                role="group"
                :aria-label="t('settings.miniapps.check.mode')"
            >
                <Button
                    v-for="value in MINIAPP_MODES"
                    :key="value"
                    type="button"
                    :variant="mode === value ? 'reply-primary' : 'reply'"
                    :disabled="busy"
                    :aria-pressed="mode === value"
                    :data-testid="`miniapp-artifact-mode-${value}`"
                    @click="mode = value"
                >
                    {{ t(`settings.miniapps.mode.${value}`) }}
                </Button>
            </div>
            <div class="flex gap-2">
                <Button
                    type="submit"
                    variant="reply-primary"
                    :disabled="busy || !name.trim()"
                    :failed="failed"
                    :error-hint="failed ? t('miniapp.editor.failed') : undefined"
                    data-testid="miniapp-artifact-save"
                >
                    {{ t('miniapp.artifact.install') }}
                </Button>
                <Button
                    type="button"
                    variant="reply"
                    :disabled="busy"
                    data-testid="miniapp-artifact-cancel"
                    @click="
                        editing = false;
                        failed = false;
                    "
                >
                    {{ t('miniapp.launch.cancel') }}
                </Button>
            </div>
        </form>
        <Button
            v-else
            variant="reply"
            :disabled="busy"
            data-testid="miniapp-artifact-convert"
            @click="editing = true"
        >
            {{ t('miniapp.artifact.save') }}
        </Button>
    </div>
</template>
