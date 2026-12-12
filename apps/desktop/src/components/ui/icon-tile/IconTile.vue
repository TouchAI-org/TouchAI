<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiIconTile',
    });

    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import { cva, type VariantProps } from 'class-variance-authority';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * Unified Warm Paper Craft icon tile primitive (DESIGN.md § 7).
     * Replaces duplicated icon-box spans across EmptyState, ToolLogEntry, dialogs,
     * and headers with consistent sizing, concentric radii, and semantic tones.
     */
    const tileVariants = cva('inline-flex shrink-0 items-center justify-center', {
        variants: {
            size: {
                xs: 'size-7 rounded-control-sm',
                sm: 'size-8 rounded-control-sm',
                md: 'size-10 rounded-control',
                lg: 'size-12 rounded-card',
            },
            tone: {
                neutral: 'bg-surface-sunken text-text-heading',
                muted: 'bg-surface-sunken text-text-secondary',
                subtle: 'bg-surface-sunken text-text-tertiary',
                soft: 'bg-surface-neutral-soft text-text-secondary',
                success: 'bg-status-success-surface text-status-success',
                warning: 'bg-status-warning-surface text-status-warning',
                danger: 'bg-status-danger-surface text-status-danger',
            },
            shape: {
                tile: '',
                circle: 'rounded-full',
            },
        },
        defaultVariants: {
            size: 'md',
            tone: 'neutral',
            shape: 'tile',
        },
    });

    type TileVariants = VariantProps<typeof tileVariants>;
    export type IconTileSize = NonNullable<TileVariants['size']>;
    export type IconTileTone = NonNullable<TileVariants['tone']>;
    export type IconTileShape = NonNullable<TileVariants['shape']>;

    const ICON_SIZE_CLASSES: Record<IconTileSize, string> = {
        xs: 'size-4',
        sm: 'size-4',
        md: 'size-5',
        lg: 'size-5',
    };

    const props = withDefaults(
        defineProps<{
            icon: AppIconName;
            size?: IconTileSize;
            tone?: IconTileTone;
            shape?: IconTileShape;
            class?: HTMLAttributes['class'];
            iconClass?: HTMLAttributes['class'];
        }>(),
        {
            size: 'md',
            tone: 'neutral',
            shape: 'tile',
            class: '',
            iconClass: '',
        }
    );

    const rootClass = computed(() =>
        cn(tileVariants({ size: props.size, tone: props.tone, shape: props.shape }), props.class)
    );
    const resolvedIconClass = computed(() => cn(ICON_SIZE_CLASSES[props.size], props.iconClass));
</script>

<template>
    <span data-slot="icon-tile" aria-hidden="true" :class="rootClass">
        <AppIcon :name="icon" :class="resolvedIconClass" />
    </span>
</template>
