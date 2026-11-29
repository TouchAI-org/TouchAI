<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { Dialog, DialogContent } from '@components/ui/dialog';

    import { cn } from '@/lib/utils';

    interface Props {
        open?: boolean;
        maxWidthClass?: string;
        dismissible?: boolean;
        contentClass?: string;
    }

    interface Emits {
        (e: 'close'): void;
        (e: 'closed'): void;
    }

    const props = withDefaults(defineProps<Props>(), {
        open: true,
        maxWidthClass: 'max-w-md',
        dismissible: false,
        contentClass: '',
    });

    const emit = defineEmits<Emits>();

    const onOpenChange = (open: boolean) => {
        if (!open && props.dismissible) {
            emit('close');
        }
    };

    const preventWhenLocked = (event: Event) => {
        if (!props.dismissible) {
            event.preventDefault();
        }
    };

    const onAnimationEnd = (event: AnimationEvent) => {
        if (event.target === event.currentTarget && event.animationName === 't-modal-out') {
            emit('closed');
        }
    };
</script>

<template>
    <Dialog :open="props.open" @update:open="onOpenChange">
        <DialogContent
            :inert="!props.open || undefined"
            :class="
                cn(
                    `w-full ${maxWidthClass} rounded-xl border border-border bg-surface-floating p-6 font-serif shadow-xl`,
                    contentClass
                )
            "
            @escape-key-down="preventWhenLocked"
            @pointer-down-outside="preventWhenLocked"
            @interact-outside="preventWhenLocked"
            @animationend="onAnimationEnd"
        >
            <slot />
        </DialogContent>
    </Dialog>
</template>
