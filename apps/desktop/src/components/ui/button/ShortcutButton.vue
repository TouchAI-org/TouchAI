<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { Tooltip } from '@components/ui/tooltip';
    import { animate, cubicBezier, motion, useMotionValue, useTransform } from 'motion-v';
    import { computed, onBeforeUnmount, ref, watch } from 'vue';

    import { Badge } from '@/components/ui/badge';
    import { useMotion } from '@/composables/useMotion';

    import Button from './Button.vue';

    const props = withDefaults(
        defineProps<{
            shortcut?: string;
            revealed: boolean;
            expand?: 'left' | 'right';
            emphasizePressed?: boolean;
        }>(),
        { shortcut: '', expand: 'right' }
    );

    const { reducedMotion, transitions } = useMotion();
    const progress = useMotionValue(0);
    const labelWidth = useMotionValue(0);
    const labelInset = useMotionValue(0);
    const labelRef = ref<HTMLElement | null>(null);
    const ease = transitions.value.fast.ease;
    const smooth = Array.isArray(ease) ? cubicBezier(...ease) : undefined;
    // A single timeline makes interrupted presses and releases retrace the same stages.
    const backgroundOpacity = useTransform(progress, [0, 0.3, 1], [0, 1, 1]);
    const expansion = useTransform(progress, [0, 0.3, 1], [0, 0, 1], { ease: smooth });
    const width = useTransform<number, number>(
        [expansion, labelWidth],
        ([fraction, measured]) => fraction! * measured!
    );
    const opacity = useTransform<number, number>(
        [width, labelWidth, labelInset],
        ([visible = 0, total = 0, inset = 0]) =>
            total > inset ? Math.max(0, Math.min(1, (visible - inset) / (total - inset))) : 0
    );
    const keyshortcuts = computed(
        () =>
            props.shortcut
                .replace(/Ctrl/g, 'Control')
                .replace(/Cmd/g, 'Meta')
                .replace(/Option/g, 'Alt') || undefined
    );
    let animation: ReturnType<typeof animate> | undefined;

    watch(
        labelRef,
        (element, _previous, onCleanup) => {
            if (!element) {
                labelWidth.set(0);
                return;
            }
            const measure = () => {
                labelWidth.set(element.getBoundingClientRect().width);
                labelInset.set(
                    Number.parseFloat(getComputedStyle(element).paddingInlineStart) || 0
                );
            };
            measure();
            const observer = new ResizeObserver(measure);
            observer.observe(element);
            onCleanup(() => observer.disconnect());
        },
        { flush: 'post' }
    );

    watch(
        [() => props.revealed && Boolean(props.shortcut), reducedMotion],
        ([revealed]) => {
            animation?.stop();
            const target = revealed ? 1 : 0;
            const duration = revealed
                ? transitions.value.quick.duration + transitions.value.fast.duration
                : transitions.value.fast.duration;
            if (reducedMotion.value || !duration) {
                progress.set(target);
                return;
            }
            animation = animate(progress, target, {
                duration: duration * Math.abs(target - progress.get()),
                ease: 'linear',
            });
        },
        { immediate: true }
    );

    onBeforeUnmount(() => {
        animation?.stop();
        progress.destroy();
        labelWidth.destroy();
        labelInset.destroy();
    });
</script>

<template>
    <Tooltip as-child :text="shortcut">
        <Button
            variant="chrome"
            size="icon-sm"
            class="group/shortcut relative w-auto min-w-7 justify-start gap-0 overflow-hidden p-0 hover:bg-shortcut-surface aria-expanded:bg-shortcut-surface"
            :class="[
                expand === 'left' && 'flex-row-reverse',
                emphasizePressed
                    ? 'aria-pressed:bg-surface-selected'
                    : 'aria-pressed:bg-shortcut-surface',
            ]"
            :aria-keyshortcuts="keyshortcuts"
        >
            <motion.span
                aria-hidden="true"
                data-slot="shortcut-background"
                class="pointer-events-none absolute inset-0 rounded-md bg-shortcut-surface"
                :class="{ 'group-aria-pressed/shortcut:bg-surface-selected': emphasizePressed }"
                :style="{ opacity: backgroundOpacity }"
            />
            <span
                data-slot="shortcut-icon"
                class="relative inline-flex size-7 shrink-0 items-center justify-center"
            >
                <slot />
            </span>
            <motion.span
                v-if="shortcut"
                aria-hidden="true"
                data-slot="shortcut-label"
                class="relative flex min-w-0 overflow-hidden"
                :class="{ 'justify-end': expand === 'left' }"
                :style="{ width, opacity }"
            >
                <span
                    ref="labelRef"
                    class="flex w-max shrink-0 items-center"
                    :class="expand === 'left' ? 'pl-1.5' : 'pr-1.5'"
                >
                    <Badge
                        as="kbd"
                        variant="shortcut"
                        :class="{
                            'group-aria-pressed/shortcut:bg-surface-active-strong':
                                emphasizePressed,
                        }"
                    >
                        {{ shortcut }}
                    </Badge>
                </span>
            </motion.span>
        </Button>
    </Tooltip>
</template>
