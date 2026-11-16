<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiButton',
    });

    import { cva, type VariantProps } from 'class-variance-authority';
    import { Primitive, type PrimitiveProps } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * layout 轴存在的理由：
     *
     * 项目里有三族按钮，它们的「基础类」就不同，不只是颜色不同：
     *   - default 族（ui/button 既有）：inline-flex / rounded-control / text-sm /
     *     disabled:pointer-events-none
     *   - settings 族（原 .settings-button-*）：rounded-control / text-dense /
     *     px-3.5 py-1.5 / disabled:cursor-not-allowed
     *   - icon 族（原 .settings-icon-button）：flex h-8 w-8 /
     *     rounded-control / 无字号 / 无内边距
     *
     * 若把它们塞进同一个 base，会产生十几处声明冲突，且 disabled:pointer-events-none
     * 会让 disabled:cursor-not-allowed 永久失效（光标由指针下方元素决定）。
     * 因此把「布局与尺寸体系」抽成独立的 layout 轴，与颜色（variant）正交。
     *
     * layout 不对外暴露为业务概念：调用点只写 variant，由 resolveLayout 推导。
     */
    const buttonVariants = cva('outline-none focus-visible:bg-focus-surface', {
        variants: {
            layout: {
                default:
                    'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control text-sm font-medium t-press disabled:pointer-events-none disabled:opacity-50',
                settings:
                    'rounded-control px-3.5 py-1.5 text-dense font-medium shadow-none transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                icon: 'flex h-8 w-8 items-center justify-center rounded-control transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                logo: 'relative inline-flex size-9 shrink-0 items-center justify-center rounded-full disabled:pointer-events-none disabled:opacity-50',
            },
            variant: {
                primary:
                    'bg-text-primary text-text-inverse hover:bg-text-heading focus-visible:bg-text-heading focus-visible:underline underline-offset-4',
                default:
                    'bg-control text-control-foreground hover:bg-control-hover focus-visible:bg-control-hover focus-visible:underline underline-offset-4',
                strong: 'bg-control text-control-foreground hover:bg-control-hover focus-visible:bg-control-hover focus-visible:underline underline-offset-4',
                destructive:
                    'bg-control-danger text-control-foreground hover:bg-control-danger-hover focus-visible:bg-control-danger-hover focus-visible:underline underline-offset-4',
                danger: 'bg-control-danger text-control-foreground hover:bg-control-danger-hover focus-visible:bg-control-danger-hover focus-visible:underline underline-offset-4',
                outline:
                    'border border-border bg-surface-raised text-text-primary hover:bg-surface-hover',
                'outline-neutral':
                    'border border-border bg-surface-raised text-text-primary hover:bg-surface-hover',
                secondary: 'bg-card text-text-primary hover:bg-card-hover',
                filter: 'border border-border bg-surface-floating text-text-heading hover:bg-surface-hover aria-pressed:border-border-strong aria-pressed:bg-surface-selected',
                soft: 'bg-surface-neutral-soft text-text-primary hover:bg-surface-neutral focus-visible:bg-surface-neutral focus-visible:underline underline-offset-4',
                ghost: 'text-text-secondary hover:bg-surface-hover',
                'ghost-neutral':
                    'text-text-tertiary hover:bg-surface-hover hover:text-text-primary',
                chrome: 'text-search-control hover:bg-surface-hover aria-expanded:bg-surface-active aria-expanded:text-search-text aria-pressed:bg-surface-active aria-pressed:text-search-text focus-visible:outline-none focus-visible:bg-shortcut-surface focus-visible:text-search-text',
                logo: 'bg-transparent text-search-control focus-visible:outline-none focus-visible:text-search-text',
                'tag-close':
                    'shrink-0 cursor-pointer rounded-xs text-text-tertiary hover:bg-surface-hover hover:text-text-primary focus-visible:text-text-primary [&>svg]:translate-y-px',
                link: 'text-link underline-offset-4 hover:text-link-hover hover:underline',
                floating:
                    'hairline rounded-full bg-popover text-text-secondary shadow-floating-control hover:bg-card hover:text-text-primary focus-visible:text-text-primary',
                toolbar:
                    'text-muted-foreground hover:bg-surface-active hover:text-foreground focus-visible:outline-2 focus-visible:outline-focus aria-expanded:bg-surface-active aria-pressed:bg-surface-active',
                /*
                 * A vertical index rail: same resting look as `toolbar`, plus the
                 * current-section highlight the rail needs. It is a variant rather
                 * than a call-site override so the rail cannot drift per screen.
                 */
                rail: 'text-muted-foreground hover:bg-surface-active hover:text-foreground focus-visible:outline-2 focus-visible:outline-focus data-[current=true]:bg-surface-active data-[current=true]:text-foreground',
                /*
                 * A segment inside a grouped control. The track is the caller's, the
                 * pill is the primitive's: selecting lifts the segment onto the
                 * floating surface and marks it with the interactive colour.
                 */
                segment:
                    'justify-center text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-focus aria-checked:bg-surface-floating aria-checked:text-primary',
                picker: 'w-full justify-start text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus data-[highlighted=true]:bg-surface-active aria-checked:bg-surface-active',
            },
            size: {
                default: 'h-9 px-4 py-2',
                xs: 'h-7 rounded-control px-1.5 text-dense',
                sm: 'h-8 rounded-control px-3 text-xs',
                lg: 'h-10 rounded-control px-8',
                pill: 'h-8 rounded-full px-3',
                icon: 'h-9 w-9',
                'icon-sm': 'h-7 w-7',
                'icon-xs': 'size-5',
                'icon-md': 'h-8 w-8',
            },
        },
        defaultVariants: {
            layout: 'default',
            variant: 'default',
            // 故意不设 size 默认值：settings 族的尺寸已写在 layout 里，
            // 若在此回填 'default'，cva 会加上 h-9 px-4 py-2，与 layout 的
            // px-3.5 py-1.5 产生非同类属性冲突（h-9 与 py-1.5 同时生效）。
            // 由 resolvedClass 按 layout 决定是否传入 size。
        },
    });

    type ButtonVariants = VariantProps<typeof buttonVariants>;
    type ButtonVariant = NonNullable<ButtonVariants['variant']>;
    type ButtonSize = NonNullable<ButtonVariants['size']>;

    /**
     * 从 variant 推导 layout。settings 族与 icon 族的尺寸自带在 layout 内，
     * 不参与 size 轴，因此 size 对它们无意义。
     */
    const SETTINGS_VARIANTS = new Set<ButtonVariant>(['strong', 'outline-neutral', 'danger']);
    const ICON_VARIANTS = new Set<ButtonVariant>(['ghost-neutral']);

    const resolveLayout = (variant: ButtonVariant): ButtonVariants['layout'] => {
        if (variant === 'logo') return 'logo';
        if (SETTINGS_VARIANTS.has(variant)) {
            return 'settings';
        }
        if (ICON_VARIANTS.has(variant)) {
            return 'icon';
        }
        return 'default';
    };

    interface Props extends PrimitiveProps {
        variant?: ButtonVariant;
        size?: ButtonSize;
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        as: 'button',
        variant: 'default',
        // size 不设默认值，原因见 defaultVariants 处的注释
        class: '',
    });
    const delegatedProps = computed(() => {
        const delegated = { ...props } as Record<string, unknown>;
        delete delegated.class;
        delete delegated.variant;
        delete delegated.size;
        // 原生 <button> 在表单内默认是 submit。本项目当前没有 <form>，
        // 但迁移时原调用点多写有 type="button"，保持该语义以免将来引入表单时
        // 意外提交。调用点显式传 type 时以调用点为准。
        if (delegated.as === 'button' && delegated.type === undefined) {
            delegated.type = 'button';
        }
        return delegated;
    });

    const resolvedClass = computed(() => {
        const layout = resolveLayout(props.variant);

        return cn(
            buttonVariants({
                layout,
                variant: props.variant,
                // settings / icon 族的尺寸已包含在 layout 内，传 size 会与之冲突。
                // default 族未传 size 时显式回落为 'default'，保证现有调用点
                // （它们不传 size）仍然输出 h-9 px-4 py-2。
                size: layout === 'default' ? (props.size ?? 'default') : undefined,
            }),
            props.class
        );
    });
</script>

<template>
    <Primitive v-bind="delegatedProps" data-focus-managed :class="resolvedClass">
        <slot />
    </Primitive>
</template>
