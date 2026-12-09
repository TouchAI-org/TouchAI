<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import type { AppIconName } from '@components/appIconMap';
    import {
        AlertDialog,
        AlertDialogAction,
        AlertDialogCancel,
        AlertDialogContent,
    } from '@components/ui/alert-dialog';
    import { Button } from '@components/ui/button';
    import DialogStatus from '@components/ui/dialog/DialogStatus.vue';
    import { useStateMachine } from 'reka-ui';
    import { computed, watch } from 'vue';

    import { t } from '@/i18n';

    interface Props {
        open?: boolean;
        title?: string;
        message: string;
        confirmText?: string;
        cancelText?: string;
        type?: 'warning' | 'danger' | 'info';
    }

    interface Emits {
        (e: 'confirm'): void;
        (e: 'cancel'): void;
        (e: 'closed'): void;
    }

    const props = withDefaults(defineProps<Props>(), {
        open: true,
        title: '',
        confirmText: '',
        cancelText: '',
        type: 'warning',
    });

    const emit = defineEmits<Emits>();
    const { state: phase, dispatch } = useStateMachine(props.open ? 'open' : 'closed', {
        open: { confirm: 'confirmed', cancel: 'cancelled' },
        confirmed: { open: 'open', finish: 'closed' },
        cancelled: { open: 'open', finish: 'closed' },
        closed: { open: 'open' },
    } as const);
    const isOpen = computed(() => phase.value === 'open');

    const closeWithResult = (result: 'confirm' | 'cancel') => {
        if (!isOpen.value) return;
        dispatch(result);
        if (result === 'confirm') emit('confirm');
        else emit('cancel');
    };

    const handleConfirm = () => closeWithResult('confirm');
    const handleCancel = () => closeWithResult('cancel');

    // Keep the component reusable when a parent controls the lifecycle. The
    // imperative confirm composable normally leaves this at `true`, but a
    // controlled host may close and reopen the same instance.
    watch(
        () => props.open,
        (open) => {
            if (open) {
                dispatch('open');
            } else if (isOpen.value) {
                handleCancel();
            }
        }
    );

    const handleOpenChange = (open: boolean) => {
        if (!open) closeWithResult('cancel');
    };

    const handleAnimationEnd = (event: AnimationEvent) => {
        if (
            (phase.value === 'confirmed' || phase.value === 'cancelled') &&
            event.target === event.currentTarget &&
            event.animationName === 't-modal-out'
        ) {
            dispatch('finish');
            emit('closed');
        }
    };

    const iconName = (): AppIconName => {
        switch (props.type) {
            case 'danger':
                return 'exclamation-triangle';
            case 'info':
                return 'information-circle';
            default:
                return 'exclamation-triangle';
        }
    };
</script>

<template>
    <AlertDialog :open="isOpen" @update:open="handleOpenChange">
        <AlertDialogContent
            class="w-full max-w-sm rounded-panel border border-border bg-surface-floating p-6 font-serif shadow-xl"
            @escape-key-down="handleCancel"
            @pointer-down-outside="handleCancel"
            @interact-outside="handleCancel"
            @animationend="handleAnimationEnd"
        >
            <DialogStatus
                alert
                :title="title || t('common.confirmAction')"
                :message="message"
                :icon="iconName()"
            />
            <div class="mt-6 flex justify-center gap-2">
                <AlertDialogCancel as-child @click.capture="handleCancel">
                    <Button variant="outline-neutral">
                        {{ cancelText || t('common.cancel') }}
                    </Button>
                </AlertDialogCancel>
                <AlertDialogAction as-child @click.capture="handleConfirm">
                    <Button :variant="type === 'danger' ? 'danger' : 'strong'">
                        {{ confirmText || t('common.confirm') }}
                    </Button>
                </AlertDialogAction>
            </div>
        </AlertDialogContent>
    </AlertDialog>
</template>
