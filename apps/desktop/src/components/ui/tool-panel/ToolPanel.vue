<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { Tooltip } from '@components/ui/tooltip';

    defineOptions({
        name: 'UiToolPanel',
    });

    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import MotionCollapse from '@components/MotionCollapse.vue';
    import { Card } from '@components/ui/card';
    import { StatusPill } from '@components/ui/status-pill';
    import type { HTMLAttributes } from 'vue';

    /*
     * The one collapsible panel for a tool-like result.
     *
     * The generic tool call, bash and a resolved approval are the same object:
     * a leading mark, a title, an optional status and duration, and a body with
     * the literal text. They used to hand-roll that header three times, which is
     * how the bash card ended up with two headers and the approval with none.
     */
    type StatusTone = 'running' | 'success' | 'warning' | 'danger' | 'neutral';

    interface Props {
        title: string;
        icon: AppIconName;
        expanded: boolean;
        statusText?: string;
        tone?: StatusTone;
        pulse?: boolean;
        duration?: string;
        titleAttribute?: string;
        iconClass?: string;
        toggleClass?: string;
        statusClass?: string;
        durationClass?: string;
        /** Removes the body padding so a code surface can run edge to edge. */
        flush?: boolean;
        bodyClass?: HTMLAttributes['class'];
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        statusText: '',
        tone: 'neutral',
        pulse: false,
        duration: '',
        titleAttribute: '',
        iconClass: '',
        toggleClass: '',
        statusClass: '',
        durationClass: '',
        flush: false,
        bodyClass: '',
        class: '',
    });

    const emit = defineEmits<{
        (event: 'update:expanded', value: boolean): void;
    }>();

    function toggle() {
        emit('update:expanded', !props.expanded);
    }
</script>

<template>
    <Card variant="raised" padding="none" :class="['tool-panel', props.class]">
        <Tooltip as-child :text="props.titleAttribute || undefined">
            <button
                type="button"
                :class="['tool-panel__toggle', props.toggleClass]"
                :aria-expanded="props.expanded"
                @click="toggle"
            >
                <span class="tool-panel__title">
                    <AppIcon :name="props.icon" :class="['tool-panel__icon', props.iconClass]" />
                    <span class="tool-panel__identity">
                        <span class="tool-panel__label">
                            <slot name="title">{{ props.title }}</slot>
                        </span>
                        <span v-if="$slots.meta" class="tool-panel__source">
                            <slot name="meta" />
                        </span>
                    </span>
                </span>
                <span class="tool-panel__meta">
                    <StatusPill
                        v-if="props.statusText"
                        appearance="text"
                        :tone="props.tone"
                        :pulse="props.pulse"
                        :class="props.statusClass"
                    >
                        {{ props.statusText }}
                    </StatusPill>
                    <span
                        v-if="props.duration"
                        :class="['tool-panel__duration', props.durationClass]"
                        data-no-i18n="true"
                        translate="no"
                    >
                        {{ props.duration }}
                    </span>
                    <AppIcon
                        name="chevron-right"
                        :class="[
                            'tool-panel__arrow',
                            { 'tool-panel__arrow--expanded': props.expanded },
                        ]"
                    />
                </span>
            </button>
        </Tooltip>

        <MotionCollapse :open="props.expanded" lazy>
            <div
                :class="[
                    'tool-panel__body',
                    { 'tool-panel__body--flush': props.flush },
                    props.bodyClass,
                ]"
            >
                <slot name="body" />
            </div>
        </MotionCollapse>
    </Card>
</template>

<style scoped>
    .tool-panel {
        overflow: hidden;
    }

    .tool-panel__toggle {
        display: flex;
        width: 100%;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        border: 0;
        background: transparent;
        padding: calc(var(--spacing) * 3);
        font-family: var(--font-serif);
        text-align: left;
        cursor: pointer;
        transition: background-color var(--duration-quick) var(--ease-smooth-out);
    }

    .tool-panel__toggle:hover {
        background: var(--color-card-hover);
    }

    .tool-panel__title {
        display: inline-flex;
        min-width: 0;
        align-items: center;
        gap: 0.5rem;
    }

    .tool-panel__icon {
        width: 1em;
        height: 1em;
        flex-shrink: 0;
        color: var(--tool-panel-icon, var(--color-text-secondary));
    }

    .tool-panel__label {
        display: block;
        min-width: 0;
        overflow: hidden;
        color: var(--color-card-foreground);
        font-size: var(--text-compact);
        font-weight: 500;
        line-height: 1.35;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .tool-panel__identity {
        min-width: 0;
    }

    .tool-panel__source {
        display: block;
        overflow: hidden;
        color: var(--color-text-tertiary);
        font-size: var(--text-caption);
        line-height: 1.5;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .tool-panel__meta {
        display: inline-flex;
        flex-shrink: 0;
        align-items: center;
        gap: calc(var(--spacing) * 2);
    }

    .tool-panel__duration {
        color: var(--color-text-tertiary);
        font-size: var(--text-caption);
        line-height: 1.25;
        font-variant-numeric: tabular-nums;
    }

    .tool-panel__arrow {
        width: 0.875rem;
        height: 0.875rem;
        flex-shrink: 0;
        color: var(--color-text-tertiary);
        transition:
            transform var(--duration-quick) var(--ease-smooth-out),
            color var(--duration-quick) var(--ease-smooth-out);
    }

    .tool-panel__toggle:hover .tool-panel__arrow {
        color: var(--color-text-secondary);
    }

    .tool-panel__arrow--expanded {
        transform: rotate(90deg);
    }

    .tool-panel__body {
        padding: 0 0.8rem 0.8rem;
    }

    .tool-panel__body--flush {
        padding: 0;
    }
</style>
