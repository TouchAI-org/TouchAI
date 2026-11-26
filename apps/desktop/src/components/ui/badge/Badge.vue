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

    /*
     * 项目里有两族胶囊标签，结构和使用场景都不同，不能合并成一个 base：
     *
     *   toggle  能力开关 chip（AddModelDialog / EditModelDialog，共 10 处）
     *           <button>，可点击，有 active 双态，基础类
     *           rounded px-1.5 py-0.5 text-xs font-medium transition-colors
     *
     *   tag     能力展示标签（ModelCapabilityTags，内部循环 5 种色）
     *           <span>，不可点击，无 active 态，基础类
     *           inline-flex min-w-0 items-center rounded text-center font-medium
     *           break-words whitespace-normal + max-w-* 与字号由 size 决定
     *
     * tag 族缺了 min-w-0 / break-words / max-w-* 会在窄卡片里溢出，
     * 所以用 variant 区分「基础类」，而不是只区分颜色。
     * source 复用服务商来源标签的白底、细边框与阴影，供服务商等来源标记使用。
     */
    const badgeVariants = cva('', {
        variants: {
            variant: {
                toggle: 'rounded px-1.5 py-0.5 text-xs font-medium transition-colors focus-visible:underline focus-visible:decoration-text-secondary focus-visible:underline-offset-4',
                tag: 'inline-flex min-w-0 items-center rounded text-center font-medium break-words whitespace-normal',
                source: 'inline-flex min-w-max items-center rounded border border-badge-border bg-badge-surface px-1 py-0.5 text-3xs leading-none whitespace-nowrap text-badge-foreground shadow-sm',
                shortcut:
                    'inline-flex h-5 shrink-0 items-center justify-center rounded-xs px-1.5 font-serif text-dense font-normal leading-none whitespace-nowrap',
                input: 'inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-sm pr-1.5 pl-2.5 font-sans text-base font-normal leading-none whitespace-nowrap',
            },
            size: {
                sm: 'max-w-[5.75rem] px-1 py-0.5 text-2xs leading-tight',
                md: 'max-w-[7.5rem] px-1.5 py-0.5 text-xs leading-tight',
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
                strong: '',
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
        /** 仅 toggle 族有意义：开启时用 tone 色，关闭时统一用 neutral */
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

    const toneClass = computed(() => {
        if (props.variant === 'source') return '';
        if (props.variant === 'shortcut') return 'bg-shortcut-keycap text-text-secondary';
        if (props.variant === 'input') return 'bg-surface-active text-text-primary';
        if (props.variant === 'tag') return 'bg-card text-text-secondary';
        if (props.tone === 'strong') {
            return props.active
                ? 'bg-surface-active text-text-strong hover:bg-surface-hover'
                : 'bg-surface-sunken text-text-strong hover:bg-surface-hover';
        }
        if (props.active) return 'bg-control text-control-foreground hover:bg-control-hover';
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
