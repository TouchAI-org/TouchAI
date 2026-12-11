<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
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
            variant?: 'chrome' | 'floating' | 'overlay';
        }>(),
        { shortcut: '', expand: 'right', variant: 'chrome' }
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
                .replace(/Option/g, 'Alt')
                .replace(/\b(Up|Down|Left|Right)\b/g, 'Arrow$1') || undefined
    );
    let animation: ReturnType<typeof animate> | undefined;
    const keys = computed(() => props.shortcut.split('+').filter(Boolean));
    const keyLabels: Readonly<Record<string, string>> = {
        Enter: '↵',
        Up: '↑',
        Down: '↓',
        Left: '←',
        Right: '→',
    };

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
    <Button
        :variant="variant"
        size="icon-sm"
        class="group/shortcut relative w-auto min-w-7 justify-start gap-0 overflow-hidden p-0"
        :class="[
            expand === 'left' && 'flex-row-reverse',
            variant === 'floating'
                ? 'hover:bg-popover focus-visible:bg-popover aria-expanded:bg-popover aria-pressed:bg-popover'
                : variant === 'overlay'
                  ? ''
                  : [
                        'hover:bg-shortcut-surface aria-expanded:bg-shortcut-surface',
                        emphasizePressed
                            ? 'aria-pressed:bg-surface-selected'
                            : 'aria-pressed:bg-shortcut-surface',
                    ],
        ]"
        :style="
            variant === 'chrome'
                ? { '--color-shortcut-keycap': 'var(--color-surface-elevated)' }
                : undefined
        "
        :aria-keyshortcuts="keyshortcuts"
        :data-shortcut-overlay="variant === 'overlay' || undefined"
    >
        <motion.span
            v-if="variant === 'chrome'"
            aria-hidden="true"
            data-slot="shortcut-background"
            class="pointer-events-none absolute inset-0 bg-shortcut-surface"
            :class="{ 'group-aria-pressed/shortcut:bg-surface-selected': emphasizePressed }"
            :style="{ opacity: backgroundOpacity, borderRadius: 'inherit' }"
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
                class="flex w-max shrink-0 items-center gap-1"
                :class="expand === 'left' ? 'pl-1.5' : 'pr-1.5'"
            >
                <Badge v-for="(key, index) in keys" :key="index" as="kbd" variant="shortcut">
                    {{ keyLabels[key] ?? key }}
                </Badge>
            </span>
        </motion.span>
    </Button>
</template>

<style scoped>
    [data-shortcut-overlay] {
        color: var(--shortcut-overlay-foreground, var(--color-text-inverse));
        transition:
            color var(--shortcut-overlay-color-duration, var(--duration-quick))
                var(--ease-smooth-out),
            background-color var(--duration-quick) var(--ease-smooth-out),
            opacity var(--duration-quick) var(--ease-smooth-out),
            scale var(--duration-quick) var(--ease-smooth-out);
    }

    [data-shortcut-overlay]:is([aria-expanded='true'], [aria-pressed='true'], :focus-visible) {
        color: var(
            --shortcut-overlay-active-foreground,
            var(--shortcut-overlay-foreground, var(--color-text-inverse))
        );
    }
</style>
