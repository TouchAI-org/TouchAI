<script setup lang="ts">
    import type { AppIconName } from '@components/appIconMap';
    import DialogShell from '@components/DialogShell.vue';
    import { Button } from '@components/ui/button';
    import DialogStatus from '@components/ui/dialog/DialogStatus.vue';
    import { ScrollFade } from '@components/ui/scroll-fade';

    import { t } from '@/i18n';

    const props = withDefaults(
        defineProps<{
            open: boolean;
            title: string;
            description: string;
            icon: AppIconName;
            confirmLabel: string;
            dismissible?: boolean;
            cancelDisabled?: boolean;
            confirmDisabled?: boolean;
            confirmVariant?: 'strong' | 'danger';
            confirmTestId?: string;
            cancelTestId?: string;
        }>(),
        {
            dismissible: true,
            cancelDisabled: false,
            confirmDisabled: false,
            confirmVariant: 'strong',
            confirmTestId: undefined,
            cancelTestId: undefined,
        }
    );
    const emit = defineEmits<{ close: []; confirm: []; closed: [] }>();
</script>

<template>
    <DialogShell
        :open="props.open"
        :dismissible="props.dismissible"
        max-width-class="max-w-xl"
        content-class="flex flex-col overflow-hidden"
        @close="emit('close')"
        @closed="emit('closed')"
    >
        <DialogStatus
            class="shrink-0"
            :title="props.title"
            :message="props.description"
            :icon="props.icon"
            description-hidden
        />
        <ScrollFade
            class="settings-scrollbar settings-scrollbar-start-aligned my-4 min-h-0 flex-1 space-y-4"
        >
            <slot />
        </ScrollFade>
        <div class="flex shrink-0 items-center justify-between gap-3">
            <div v-if="$slots.note" class="min-w-0 text-caption text-text-secondary tabular-nums">
                <slot name="note" />
            </div>
            <div class="ml-auto flex shrink-0 items-center gap-2">
                <Button
                    variant="outline"
                    :data-testid="props.cancelTestId"
                    :disabled="props.cancelDisabled"
                    @click="emit('close')"
                >
                    {{ t('common.cancel') }}
                </Button>
                <Button
                    :variant="props.confirmVariant"
                    :data-testid="props.confirmTestId"
                    :disabled="props.confirmDisabled"
                    @click="emit('confirm')"
                >
                    <slot name="confirm">{{ props.confirmLabel }}</slot>
                </Button>
            </div>
        </div>
    </DialogShell>
</template>
