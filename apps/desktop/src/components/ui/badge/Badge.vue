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
                toggle: 'rounded-badge px-1.5 py-0.5 text-xs font-medium transition-colors',
                tag: 'inline-flex min-w-0 items-center rounded-badge text-center font-medium break-words whitespace-normal',
                source: 'hairline inline-flex min-w-max items-center rounded-badge bg-badge-surface px-1 pt-px pb-0.75 text-3xs leading-normal whitespace-nowrap text-badge-foreground shadow-none',
                shortcut:
                    'inline-flex h-5 shrink-0 items-center justify-center rounded-badge px-1.5 font-mono text-dense font-normal leading-normal whitespace-nowrap tabular-nums',
                option: 'inline-flex size-6 shrink-0 items-center justify-center rounded-badge font-serif text-xs font-medium leading-normal',
                input: 'inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-control-sm pr-1.5 pl-2.5 font-serif text-compact font-normal leading-5 whitespace-nowrap',
                icon: 'inline-flex size-5 shrink-0 items-center justify-center rounded-full',
            },
            size: {
                sm: 'max-w-23 px-1 py-0.5 text-2xs leading-normal',
                md: 'max-w-30 px-1.5 py-0.5 text-xs leading-normal',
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
        if (props.variant === 'icon') return tagTones[props.tone];
        if (props.variant === 'tag') {
            return `${tagTones[props.tone]} shadow-badge`;
        }
        return props.active
            ? toggleTones[props.tone]
            : 'bg-card text-text-tertiary hover:bg-card-hover hover:text-text-primary';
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
