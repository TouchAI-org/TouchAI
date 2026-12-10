<script setup lang="ts">
    import type { AppIconName } from '@components/appIconMap';
    import DialogShell from '@components/DialogShell.vue';
    import { Button } from '@components/ui/button';
    import DialogStatus from '@components/ui/dialog/DialogStatus.vue';
    import { ProgressBar } from '@components/ui/progress-bar';
    import { computed } from 'vue';

    const props = withDefaults(
        defineProps<{
            title: string;
            message: string;
            open?: boolean;
            progress?: number; // 0-100
            status?: 'loading' | 'success' | 'warning' | 'error' | 'info';
            dismissible?: boolean;
            actionLabel?: string;
            cancelLabel?: string;
            actionDisabled?: boolean;
            detail?: string;
        }>(),
        {
            open: true,
            progress: undefined,
            status: 'loading',
            actionLabel: undefined,
            cancelLabel: undefined,
            detail: undefined,
            dismissible: false,
            actionDisabled: false,
        }
    );

    const emit = defineEmits<{
        dismiss: [];
        closed: [];
        action: [];
        cancel: [];
    }>();

    const icon = computed<AppIconName>(() => {
        switch (props.status) {
            case 'success':
                return 'check-circle';
            case 'error':
                return 'x-circle';
            case 'warning':
                return 'exclamation-triangle';
            case 'info':
                return 'information-circle';
            default:
                return 'refresh';
        }
    });

    const isSpinning = computed(() => props.status === 'loading' || !props.status);
</script>

<template>
    <DialogShell
        :open="props.open"
        max-width-class="max-w-sm"
        :dismissible="props.dismissible"
        @close="emit('dismiss')"
        @closed="emit('closed')"
    >
        <div class="flex flex-col items-center justify-center text-center">
            <DialogStatus
                :title="title"
                :message="message"
                :icon="icon"
                :spinning="isSpinning"
                message-test-id="progress-message"
            />
            <p
                v-if="detail"
                class="mt-2 text-caption text-text-secondary tabular-nums"
                role="status"
            >
                {{ detail }}
            </p>
            <slot />

            <ProgressBar
                v-if="progress !== undefined"
                :value="progress"
                :label="message"
                show-percentage
                class="mt-6"
            />
            <div v-if="actionLabel || cancelLabel" class="mt-6 flex w-full justify-center gap-2">
                <Button
                    v-if="cancelLabel"
                    variant="outline"
                    :disabled="actionDisabled"
                    data-testid="data-operation-cancel"
                    @click="emit('cancel')"
                >
                    {{ cancelLabel }}
                </Button>
                <Button
                    v-if="actionLabel"
                    variant="strong"
                    :disabled="actionDisabled"
                    data-testid="data-operation-action"
                    @click="emit('action')"
                >
                    {{ actionLabel }}
                </Button>
            </div>
        </div>
    </DialogShell>
</template>
