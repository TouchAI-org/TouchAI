<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiButton',
        inheritAttrs: false,
    });

    import AppIcon from '@components/AppIcon.vue';
    import { Tooltip } from '@components/ui/tooltip';
    import { cva, type VariantProps } from 'class-variance-authority';
    import { Primitive, type PrimitiveProps } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed, useAttrs } from 'vue';

    import { t } from '@/i18n';
    import { cn } from '@/lib/utils';

    /*
     * Unified Warm Paper Craft button primitive (DESIGN.md § 4.1, § 5, § 7).
     *
     * - Full-family `.t-press` tactile feedback across all button layouts.
     * - Unified geometry axis: `variant` owns surface/tone, `size` owns height/padding/text
     *   so sibling action buttons (e.g. `outline` + `strong`/`danger`) always match in size.
     * - Matte recessed disabled state (warm sunken surface + muted ink, never ghost opacity).
     * - Zero-jitter `inline-grid` stacking for `loading` and Channel 1 `failed` Retry states
     *   (240ms dampened horizontal shake + warm charcoal RotateCcw + Retry, zero red fill).
     * - `icon-xs` keeps its 20px visual box while expanding its hit target to 28x28px.
     */
    const buttonVariants = cva('t-press outline-none focus-visible:bg-focus-surface', {
        variants: {
            layout: {
                default:
                    'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control text-sm font-medium disabled:pointer-events-none disabled:cursor-not-allowed',
                icon: 'flex h-7 w-7 items-center justify-center rounded-control-sm transition-colors disabled:cursor-not-allowed',
                logo: 'relative inline-flex size-8 shrink-0 items-center justify-center rounded-full disabled:pointer-events-none disabled:cursor-not-allowed',
                /**
                 * Bare: only the interaction contract. Used by cards and list rows that own
                 * their own surface, padding and type, so the primitive never leaks a default
                 * height, radius, font weight or gap into them.
                 */
                bare: 't-press outline-none focus-visible:bg-focus-surface disabled:cursor-not-allowed',
                reply: 'inline-flex min-h-8 w-fit max-w-full items-center justify-center gap-2 rounded-sm px-3 py-1.5 font-sans text-compact leading-normal font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50',
            },
            variant: {
                primary:
                    'bg-text-primary text-text-inverse enabled:hover:bg-text-heading focus-visible:bg-text-heading focus-visible:underline underline-offset-4 disabled:bg-surface-sunken disabled:text-text-tertiary',
                default:
                    'bg-control text-control-foreground enabled:hover:bg-control-hover focus-visible:bg-control-hover focus-visible:underline underline-offset-4 disabled:bg-surface-sunken disabled:text-text-tertiary',
                strong: 'bg-control text-control-foreground enabled:hover:bg-control-hover focus-visible:bg-control-hover focus-visible:underline underline-offset-4 disabled:bg-surface-sunken disabled:text-text-tertiary',
                destructive:
                    'bg-control-danger text-control-foreground enabled:hover:bg-control-danger-hover focus-visible:bg-control-danger-hover focus-visible:underline underline-offset-4 disabled:bg-surface-sunken disabled:text-text-tertiary',
                danger: 'bg-control-danger text-control-foreground enabled:hover:bg-control-danger-hover focus-visible:bg-control-danger-hover focus-visible:underline underline-offset-4 disabled:bg-surface-sunken disabled:text-text-tertiary',
                outline:
                    'hairline bg-surface-raised text-text-primary enabled:hover:bg-surface-hover disabled:bg-surface-sunken disabled:text-text-tertiary',
                secondary:
                    'bg-card text-text-primary enabled:hover:bg-card-hover disabled:bg-surface-sunken disabled:text-text-tertiary',
                filter: 'hairline bg-surface-floating text-text-heading enabled:hover:bg-surface-hover aria-pressed:bg-surface-selected disabled:bg-surface-sunken disabled:text-text-tertiary',
                soft: 'bg-surface-neutral-soft text-text-primary enabled:hover:bg-surface-neutral focus-visible:bg-surface-neutral focus-visible:underline underline-offset-4 disabled:bg-surface-sunken disabled:text-text-tertiary',
                ghost: 'text-text-secondary enabled:hover:bg-surface-hover disabled:bg-transparent disabled:text-text-tertiary disabled:opacity-60',
                /**
                 * Quiet: tint the ink on hover without painting a surface, for inline and
                 * icon-only affordances inside a row that already owns its hover treatment.
                 */
                quiet: 'bg-transparent text-text-secondary enabled:hover:text-text-primary focus-visible:bg-focus-surface disabled:bg-transparent disabled:text-text-tertiary disabled:opacity-60',
                'ghost-neutral':
                    'text-text-tertiary enabled:hover:bg-surface-hover enabled:hover:text-text-primary disabled:bg-transparent disabled:text-text-tertiary disabled:opacity-60',
                chrome: 'text-search-control enabled:hover:bg-surface-hover aria-expanded:bg-surface-active aria-expanded:text-search-text aria-pressed:bg-surface-active aria-pressed:text-search-text focus-visible:outline-none focus-visible:bg-shortcut-surface focus-visible:text-search-text disabled:bg-transparent disabled:text-text-tertiary disabled:opacity-60',
                logo: 'bg-transparent text-search-control focus-visible:outline-none focus-visible:text-search-text disabled:opacity-60',
                'tag-close':
                    'shrink-0 cursor-pointer rounded-badge text-text-tertiary enabled:hover:bg-surface-hover enabled:hover:text-text-primary focus-visible:text-text-primary [&>svg]:translate-y-px disabled:opacity-60',
                link: 'text-link underline-offset-4 enabled:hover:text-link-hover enabled:hover:underline disabled:text-text-tertiary disabled:opacity-60',
                floating:
                    'rounded-full bg-popover text-text-secondary shadow-floating-control enabled:hover:bg-card enabled:hover:text-text-primary focus-visible:text-text-primary disabled:bg-surface-sunken disabled:text-text-tertiary',
                overlay:
                    'cursor-pointer rounded-full text-text-inverse hover:bg-text-inverse/15 hover:text-text-inverse aria-expanded:bg-text-inverse/15 aria-pressed:bg-text-inverse/20 focus-visible:bg-text-inverse/15 focus-visible:text-text-inverse',
                'reply-primary':
                    'border border-visual-reply-border bg-visual-reply-control text-visual-reply-text shadow-xs hover:bg-visual-reply-control-hover',
                reply: 'border border-transparent text-visual-reply-muted hover:bg-visual-reply-control-hover hover:text-visual-reply-text',
            },
            size: {
                default: 'h-8 rounded-control-sm px-3 text-xs',
                xs: 'h-7 rounded-control-sm px-1.5 text-dense',
                sm: 'h-7 rounded-control-sm px-2 text-dense',
                lg: 'h-9 rounded-control px-6',
                pill: 'h-7 rounded-control-sm px-2.5',
                icon: 'h-8 w-8 rounded-control-sm',
                'icon-sm': 'h-7 w-7 rounded-control-sm',
                'icon-xs': 't-hit-expand size-5 rounded-badge',
                'icon-md': 'h-7 w-7 rounded-control-sm',
            },
        },
        compoundVariants: [
            { variant: 'floating', class: 'rounded-full' },
            { variant: 'overlay', class: 'rounded-full' },
        ],
        defaultVariants: {
            layout: 'default',
            variant: 'default',
        },
    });

    type ButtonVariants = VariantProps<typeof buttonVariants>;
    type ButtonVariant = NonNullable<ButtonVariants['variant']>;
    type ButtonSize = NonNullable<ButtonVariants['size']>;

    const ICON_VARIANTS = new Set<ButtonVariant>(['ghost-neutral']);

    const resolveLayout = (variant: ButtonVariant): ButtonVariants['layout'] => {
        if (variant === 'logo') return 'logo';
        if (ICON_VARIANTS.has(variant)) {
            return 'icon';
        }
        if (variant === 'reply' || variant === 'reply-primary') {
            return 'reply';
        }
        return 'default';
    };

    interface Props extends PrimitiveProps {
        variant?: ButtonVariant;
        size?: ButtonSize;
        /** Overrides the layout the variant would otherwise resolve to. */
        layout?: ButtonVariants['layout'];
        /** In-place zero-jitter loading spinner state. */
        loading?: boolean;
        /** Channel 1 Option A failed state: 240ms dampened shake + warm charcoal Retry (no red fill). */
        failed?: boolean;
        /** Optional short label shown in Channel 1 failed state (defaults to i18n common.retry). */
        retryLabel?: string;
        /** Optional concise reason shown in a matte Warm Paper tooltip when failed. */
        errorHint?: string;
        disabled?: boolean;
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        as: 'button',
        variant: 'default',
        size: undefined,
        loading: undefined,
        failed: undefined,
        retryLabel: undefined,
        errorHint: undefined,
        disabled: undefined,
        class: '',
    });

    const attrs = useAttrs();
    const isStateful = computed(() => props.loading !== undefined || props.failed !== undefined);
    const isLoading = computed(() => props.loading === true);
    const isFailed = computed(() => props.failed === true && !isLoading.value);
    const resolvedDisabled = computed(() => props.disabled || isLoading.value || undefined);
    const resolvedAriaBusy = computed(() =>
        props.loading !== undefined
            ? isLoading.value || undefined
            : (attrs['aria-busy'] as boolean | 'true' | 'false' | undefined)
    );
    const dataState = computed(() =>
        isLoading.value ? 'loading' : isFailed.value ? 'failed' : undefined
    );

    const delegatedProps = computed(() => {
        const delegated = { ...props } as Record<string, unknown>;
        delete delegated.class;
        delete delegated.variant;
        delete delegated.size;
        delete delegated.layout;
        delete delegated.loading;
        delete delegated.failed;
        delete delegated.retryLabel;
        delete delegated.errorHint;
        delete delegated.disabled;
        if (delegated.as === 'button' && delegated.type === undefined) {
            delegated.type = 'button';
        }
        return delegated;
    });

    const resolvedClass = computed(() => {
        const layout = props.layout ?? resolveLayout(props.variant);

        return cn(
            buttonVariants({
                layout,
                variant: props.variant,
                size: layout === 'default' ? (props.size ?? 'default') : undefined,
            }),
            isFailed.value && 't-shake-damp',
            props.class
        );
    });
</script>

<template>
    <Tooltip v-if="isFailed && errorHint" as-child :text="errorHint">
        <Primitive
            v-bind="{ ...attrs, ...delegatedProps }"
            data-focus-managed
            :data-action-state="dataState"
            :aria-busy="resolvedAriaBusy"
            :disabled="resolvedDisabled"
            :class="resolvedClass"
        >
            <span v-if="isStateful" class="t-stack-grid">
                <span
                    class="t-stack-cell inline-flex items-center justify-center gap-2"
                    :class="{ invisible: isLoading || isFailed }"
                >
                    <slot />
                </span>
                <span
                    v-if="isFailed"
                    class="t-stack-cell inline-flex items-center justify-center gap-1.5"
                >
                    <AppIcon name="rotate-ccw" class="size-3.5 shrink-0" />
                    <span>{{ retryLabel || t('common.retry') }}</span>
                </span>
                <span
                    v-if="isLoading"
                    class="t-stack-cell inline-flex items-center justify-center"
                    aria-hidden="true"
                >
                    <AppIcon name="loader" class="size-3.5 animate-spin" />
                </span>
            </span>
            <slot v-else />
        </Primitive>
    </Tooltip>
    <Primitive
        v-else
        v-bind="{ ...attrs, ...delegatedProps }"
        data-focus-managed
        :data-action-state="dataState"
        :aria-busy="resolvedAriaBusy"
        :disabled="resolvedDisabled"
        :class="resolvedClass"
    >
        <span v-if="isStateful" class="t-stack-grid">
            <span
                class="t-stack-cell inline-flex items-center justify-center gap-2"
                :class="{ invisible: isLoading || isFailed }"
            >
                <slot />
            </span>
            <span
                v-if="isFailed"
                class="t-stack-cell inline-flex items-center justify-center gap-1.5"
            >
                <AppIcon name="rotate-ccw" class="size-3.5 shrink-0" />
                <span>{{ retryLabel || t('common.retry') }}</span>
            </span>
            <span
                v-if="isLoading"
                class="t-stack-cell inline-flex items-center justify-center"
                aria-hidden="true"
            >
                <AppIcon name="loader" class="size-3.5 animate-spin" />
            </span>
        </span>
        <slot v-else />
    </Primitive>
</template>
