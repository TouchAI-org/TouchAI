<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Button } from '@components/ui/button';
    import { onBeforeUnmount, onDeactivated, ref, watch } from 'vue';

    import { useMotion } from '@/composables/useMotion';
    import { t } from '@/i18n';

    const props = defineProps<{
        isDefault: boolean;
        guideSequence?: number;
    }>();

    const defaultButton = ref<InstanceType<typeof Button> | null>(null);
    const guided = ref(false);
    const motion = useMotion();
    let hint: Animation | null = null;
    function stopHint() {
        hint?.cancel();
        hint = null;
    }
    watch(
        [() => props.guideSequence, () => props.isDefault, defaultButton],
        () => {
            stopHint();
            guided.value = props.guideSequence !== undefined && !props.isDefault;
            const button = defaultButton.value?.$el as HTMLButtonElement | undefined;
            if (!guided.value || !button) return;
            button.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
            button.focus({ preventScroll: true });
            if (motion.reducedMotion.value || !motion.windowVisible.value || !button.animate)
                return;
            hint = button.animate(
                [
                    { opacity: 1, offset: 0 },
                    { opacity: 1, offset: 0.3 },
                    { opacity: 0, offset: 0.5 },
                    { opacity: 0, offset: 0.7 },
                    { opacity: 1, offset: 1 },
                ],
                {
                    duration: motion.transitions.value.slow.duration * 2000,
                    iterations: 2,
                    easing: 'ease-in-out',
                }
            );
        },
        { flush: 'post' }
    );
    watch([motion.reducedMotion, motion.windowVisible], () => {
        if (motion.reducedMotion.value || !motion.windowVisible.value) stopHint();
    });
    onBeforeUnmount(stopHint);
    onDeactivated(() => {
        stopHint();
        guided.value = false;
    });

    const emit = defineEmits<{
        'set-default': [];
        edit: [];
        delete: [];
    }>();
</script>

<template>
    <div class="flex shrink-0 items-center gap-1">
        <Button
            v-if="!isDefault"
            ref="defaultButton"
            variant="outline-neutral"
            :style="guided ? { opacity: 1, pointerEvents: 'auto' } : undefined"
            class="pointer-events-none mr-1 inline-flex h-7 items-center justify-center px-2 py-0 whitespace-nowrap opacity-0 group-hover/model:pointer-events-auto group-hover/model:opacity-100 group-has-[:focus-visible]/model:pointer-events-auto group-has-[:focus-visible]/model:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100"
            @click="emit('set-default')"
        >
            {{ t('settings.ai.setDefaultAction') }}
        </Button>
        <Button
            variant="ghost-neutral"
            class="h-7 w-7 rounded-control"
            :aria-label="t('common.edit')"
            @click="emit('edit')"
        >
            <AppIcon name="edit" class="h-4 w-4" />
        </Button>
        <Button
            variant="ghost-neutral"
            class="h-7 w-7 rounded-control"
            :aria-label="t('common.delete')"
            @click="emit('delete')"
        >
            <AppIcon name="delete" class="h-4 w-4" />
        </Button>
    </div>
</template>
