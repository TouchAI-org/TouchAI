<!-- Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/badge/Badge.vue -->
<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiBadge',
    });

    import { cva, type VariantProps } from 'class-variance-authority';
    import { Primitive, type PrimitiveProps } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    // Toggle badges are controls; tags preserve wrapping in compact model rows.
    const badgeVariants = cva('', {
        variants: {
            variant: {
                toggle: 'rounded-xs px-1.5 py-0.5 text-xs font-medium transition-colors',
                tag: 'inline-flex min-w-0 items-center rounded-xs text-center font-medium break-words whitespace-normal',
                source: 'inline-flex min-w-max items-center rounded-xs border border-badge-border bg-badge-surface px-1 py-0.5 text-3xs leading-none whitespace-nowrap text-badge-foreground shadow-sm',
                shortcut:
                    'inline-flex h-5 shrink-0 items-center justify-center rounded-xs px-1.5 font-serif text-dense font-normal leading-none whitespace-nowrap',
                option: 'inline-flex size-6 shrink-0 items-center justify-center rounded-xs font-serif text-xs font-medium leading-none',
                input: 'inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-control pr-1.5 pl-2.5 font-sans text-base font-normal leading-none whitespace-nowrap',
            },
            size: {
                sm: 'max-w-23 px-1 py-0.5 text-2xs leading-tight',
                md: 'max-w-30 px-1.5 py-0.5 text-xs leading-tight',
                // toggle 族的尺寸已写在 variant 里，size=auto 时不追加任何尺寸类
                auto: '',
            },
            tone: {
                blue: '',
                green: '',
                purple: '',
                orange: '',
                indigo: '',
                gray: '',
                neutral: '',
            },
        },
        defaultVariants: {
            variant: 'toggle',
            size: 'auto',
            tone: 'neutral',
        },
    });

    type BadgeVariants = VariantProps<typeof badgeVariants>;
    type BadgeVariant = NonNullable<BadgeVariants['variant']>;
    type BadgeSize = NonNullable<BadgeVariants['size']>;
    type BadgeTone = NonNullable<BadgeVariants['tone']>;

    interface Props extends PrimitiveProps {
        variant?: BadgeVariant;
        size?: BadgeSize;
        tone?: BadgeTone;
        /** Selected state for toggle controls and option keys. */
        active?: boolean;
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        as: 'span',
        variant: 'toggle',
        size: 'auto',
        tone: 'neutral',
        active: true,
        class: '',
    });

    const tagTones: Record<BadgeTone, string> = {
        blue: 'bg-badge-blue text-badge-blue-foreground',
        green: 'bg-badge-green text-badge-green-foreground',
        purple: 'bg-badge-purple text-badge-purple-foreground',
        orange: 'bg-badge-orange text-badge-orange-foreground',
        indigo: 'bg-badge-indigo text-badge-indigo-foreground',
        gray: 'bg-surface-neutral-soft text-text-secondary',
        neutral: 'bg-surface-neutral-soft text-text-secondary',
    };
    /* A toggle that is on keeps its tone's tint; only the neutral tones fall back to
     * the interface fill, so an enabled chip never reads as a primary action. */
    const toggleTones: Record<BadgeTone, string> = {
        blue: 'bg-badge-blue text-badge-blue-foreground hover:bg-badge-blue-hover',
        green: 'bg-badge-green text-badge-green-foreground hover:bg-badge-green-hover',
        purple: 'bg-badge-purple text-badge-purple-foreground hover:bg-badge-purple-hover',
        orange: 'bg-badge-orange text-badge-orange-foreground hover:bg-badge-orange-hover',
        indigo: 'bg-badge-indigo text-badge-indigo-foreground hover:bg-badge-indigo-hover',
        gray: 'bg-surface-neutral-soft text-text-secondary hover:bg-surface-neutral',
        neutral: 'bg-surface-neutral-soft text-text-primary hover:bg-surface-neutral',
    };
    const toneClass = computed(() => {
        if (props.variant === 'source') return '';
        if (props.variant === 'shortcut') return 'bg-shortcut-keycap text-text-secondary';
        if (props.variant === 'option') {
            return props.active
                ? 'bg-option-key-selected text-option-key-selected-foreground'
                : 'bg-surface-neutral-soft text-text-secondary';
        }
        if (props.variant === 'input') return 'bg-surface-active text-text-primary';
        if (props.variant === 'tag') {
            return `${tagTones[props.tone]} shadow-badge`;
        }
        if (props.variant === 'toggle') {
            return props.active
                ? (toggleTones[props.tone] ?? toggleTones.neutral)
                : 'bg-card text-text-tertiary hover:bg-card-hover hover:text-text-primary';
        }
        if (props.active) {
            return 'bg-control text-control-foreground hover:bg-control-hover';
        }
        return 'bg-card text-text-tertiary hover:bg-card-hover hover:text-text-primary';
    });

    const delegatedProps = computed(() => {
        const delegated = { ...props } as Record<string, unknown>;
        delete delegated.class;
        delete delegated.variant;
        delete delegated.size;
        delete delegated.tone;
        delete delegated.active;
        return delegated;
    });

    const resolvedClass = computed(() =>
        cn(
            badgeVariants({ variant: props.variant, size: props.size, tone: props.tone }),
            toneClass.value,
            props.class
        )
    );
</script>

<template>
    <Primitive v-bind="delegatedProps" data-slot="badge" :class="resolvedClass">
        <slot />
    </Primitive>
</template>
