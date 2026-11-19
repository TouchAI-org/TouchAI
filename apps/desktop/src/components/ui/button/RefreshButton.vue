<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

    import { motionSeconds, useMotion } from '@/composables/useMotion';

    import Button from './Button.vue';

    const props = defineProps<{ label: string; loading: boolean; disabled?: boolean }>();
    const rotor = ref<HTMLElement | null>(null);
    const motion = useMotion();
    let rotation: Animation | null = null;

    function updateRotation() {
        const element = rotor.value;
        if (!element) return;
        const transform = getComputedStyle(element).transform;
        const matrix = transform
            .match(/^matrix\(([^)]+)\)$/)?.[1]
            ?.split(',')
            .map(Number);
        const angle = matrix
            ? ((Math.atan2(matrix[1] ?? 0, matrix[0] ?? 1) * 180) / Math.PI + 360) % 360
            : 0;
        rotation?.cancel();
        rotation = null;
        element.style.transform = '';
        if (
            motion.reducedMotion.value ||
            !motion.windowVisible.value ||
            typeof element.animate !== 'function'
        )
            return;
        const tokens = getComputedStyle(document.documentElement);
        const cycle = motion.duration(
            motionSeconds(tokens.getPropertyValue('--motion-spinner-cycle')) * 1000
        );
        const quick = motion.duration(
            motionSeconds(tokens.getPropertyValue('--duration-quick-base')) * 1000
        );
        if (cycle <= 0) return;
        if (!props.loading && angle === 0) return;
        const target = props.loading ? angle + 360 : 360;
        const animation = element.animate(
            [{ transform: `rotate(${angle}deg)` }, { transform: `rotate(${target}deg)` }],
            {
                duration: props.loading ? cycle : Math.max(quick, ((target - angle) / 360) * cycle),
                iterations: props.loading ? Infinity : 1,
                easing: props.loading
                    ? 'linear'
                    : tokens.getPropertyValue('--ease-smooth-out').trim() || 'ease-out',
            }
        );
        rotation = animation;
        animation.onfinish = () => {
            if (rotation === animation) rotation = null;
        };
    }

    watch([() => props.loading, motion.reducedMotion, motion.windowVisible], updateRotation, {
        flush: 'post',
    });
    onMounted(updateRotation);
    onBeforeUnmount(() => rotation?.cancel());
</script>

<template>
    <Button
        variant="ghost-neutral"
        :aria-label="label"
        :title="label"
        :aria-busy="loading"
        :disabled="disabled || loading"
    >
        <span ref="rotor" class="grid size-4" aria-hidden="true">
            <AppIcon
                name="refresh"
                data-refresh-glyph
                class="col-start-1 row-start-1 size-4"
                :class="loading ? 'opacity-0' : 'opacity-100'"
            />
            <AppIcon
                name="loading"
                data-refresh-glyph
                class="col-start-1 row-start-1 size-4"
                :class="loading ? 'opacity-100' : 'opacity-0'"
            />
        </span>
    </Button>
</template>

<style scoped>
    [data-refresh-glyph] {
        transition: opacity var(--duration-quick) var(--ease-smooth-out);
    }
</style>
