<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import ModelLogo from '@components/ModelLogo.vue';
    import ModelTypeIcons from '@components/ModelTypeIcons.vue';
    import type { SelectableReasoningLevel } from '@touchai/models/contracts';
    import { SliderRoot, SliderThumb, SliderTrack } from 'reka-ui';
    import { computed, ref } from 'vue';

    import { Button } from '@/components/ui/button';
    import { Keycap } from '@/components/ui/keycap';
    import { ListRow } from '@/components/ui/list-row';
    import { Tooltip } from '@/components/ui/tooltip';
    import { t } from '@/i18n';
    import {
        formatShortcutForDisplay,
        isMacPlatform,
        normalizeLocalShortcutString,
    } from '@/utils/shortcuts';

    import type { ModelDropdownItem } from '../../types';

    const props = defineProps<{
        model: ModelDropdownItem;
        index: number;
        current: boolean;
        highlighted: boolean;
        favorite: boolean;
        keyboard: boolean;
        showShortcuts: boolean;
        disabled: boolean;
        shortcut: string | null;
        favoriteShortcut: string | null;
        level?: SelectableReasoningLevel;
    }>();
    const emit = defineEmits<{
        highlight: [source: 'pointer' | 'keyboard'];
        preview: [level?: SelectableReasoningLevel, anchor?: number];
        select: [level?: SelectableReasoningLevel, close?: boolean];
        favorite: [];
    }>();
    const levels = computed(() => props.model.reasoningLevels ?? []);
    const adjustable = computed(() => levels.value.length > 1);
    const levelIndex = computed(() => Math.max(0, levels.value.indexOf(props.level ?? 'off')));
    const effortFillWidth = computed(() =>
        props.level === 'off' ? 0 : ((levelIndex.value + 1) / levels.value.length) * 100
    );
    const dragging = ref(false);
    const state = computed(() => {
        if ((props.highlighted && props.keyboard) || dragging.value) return 'active';
        if (props.current) return 'selected';
        return 'default';
    });
    const shortcutLabel = computed(() => formatShortcutForDisplay(props.shortcut));
    const favoriteShortcutLabel = computed(() =>
        [props.favoriteShortcut]
            .filter(Boolean)
            .map((shortcut) => formatShortcutForDisplay(shortcut))
            .join('')
    );
    const favoriteTooltip = computed(() =>
        favoriteShortcutLabel.value
            ? `${favoriteLabel.value} (${favoriteShortcutLabel.value})`
            : favoriteLabel.value
    );
    const rowShortcutLabel = computed(() =>
        [
            props.shortcut ? ariaShortcut(props.shortcut) : null,
            props.favoriteShortcut ? ariaShortcut(props.favoriteShortcut) : null,
        ]
            .filter(Boolean)
            .join(' ')
    );
    const favoriteLabel = computed(() =>
        t('popup.modelDropdown.favorite', { model: props.model.name })
    );
    const levelLabel = computed(() =>
        props.level ? t(`popup.modelDropdown.level.${props.level}`) : ''
    );

    function ariaShortcut(shortcut: string) {
        return (normalizeLocalShortcutString(shortcut) ?? shortcut).replace(
            'Mod',
            isMacPlatform() ? 'Meta' : 'Control'
        );
    }
    let start:
        | {
              pointer: number;
              left: number;
              top: number;
              width: number;
              level: number;
          }
        | undefined;
    let ignoreClick = false;

    function beginGesture(event: PointerEvent) {
        if (props.disabled || event.button !== 0 || start) return;
        ignoreClick = false;
        emit('highlight', 'pointer');
        if (!adjustable.value) return;
        const row = event.currentTarget as HTMLElement;
        const bounds = row.getBoundingClientRect();
        start = {
            pointer: event.pointerId,
            left: event.clientX,
            top: event.clientY,
            width: bounds.width,
            level: levelIndex.value,
        };
        row.setPointerCapture?.(event.pointerId);
    }

    function moveGesture(event: PointerEvent) {
        if (!start) {
            if (event.pointerType !== 'touch') emit('highlight', 'pointer');
            return;
        }
        if (event.pointerId !== start.pointer || !start.width) return;
        const horizontal = event.clientX - start.left;
        if (!dragging.value && Math.abs(horizontal) < 4) {
            if (Math.abs(event.clientY - start.top) >= 4) ignoreClick = true;
            return;
        }
        dragging.value = true;
        const delta = Math.round((horizontal * levels.value.length) / start.width);
        const next = Math.max(0, Math.min(levels.value.length - 1, start.level + delta));
        emit('preview', levels.value[next], event.clientX);
    }

    function cancelGesture() {
        if (!start) return;
        start = undefined;
        dragging.value = false;
        ignoreClick = true;
        emit('preview');
    }

    function endGesture(event: PointerEvent) {
        if (!start || event.pointerId !== start.pointer) return;
        start = undefined;
        if (!dragging.value) return;
        const level = props.level;
        dragging.value = false;
        ignoreClick = true;
        emit('select', level, false);
        emit('preview');
        emit('highlight', 'pointer');
    }

    function selectAtPosition(event: MouseEvent) {
        if (ignoreClick) {
            ignoreClick = false;
            return;
        }
        const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
        if (!adjustable.value || !bounds.width || (!event.detail && !event.clientX)) {
            emit('select', props.level);
            return;
        }
        const position = (event.clientX - bounds.left) / bounds.width;
        const index = Math.min(
            levels.value.length - 1,
            Math.max(0, Math.floor(position * levels.value.length))
        );
        emit('select', levels.value[index]);
    }

    function previewFromKeyboard(values: number[] | undefined) {
        if (values?.[0] !== undefined) emit('preview', levels.value[values[0] - 1]);
    }
</script>

<template>
    <ListRow
        as="div"
        role="group"
        :state="state"
        :aria-label="`${model.name}, ${model.providerName}`"
        :aria-current="current || undefined"
        :aria-keyshortcuts="rowShortcutLabel || undefined"
        :disabled="disabled"
        :data-model-id="model.id"
        :data-model-index="index"
        :data-highlighted="highlighted"
        :data-effort-slider="adjustable || undefined"
        :data-effort="level"
        class="model-dropdown-row t-dropdown-option group/effort relative isolate h-10 shrink-0 cursor-pointer touch-pan-y items-center overflow-hidden py-0 text-body select-none data-[state=active]:bg-row-active data-[state=selected]:bg-model-picker-selection"
        @focusin="emit('highlight', 'keyboard')"
        @pointerdown="beginGesture"
        @pointermove="moveGesture"
        @pointerup="endGesture"
        @pointercancel="cancelGesture"
        @lostpointercapture="cancelGesture"
        @keydown.esc="cancelGesture"
        @click="selectAtPosition"
    >
        <SliderRoot
            v-if="adjustable"
            class="peer/slider pointer-events-none absolute inset-0"
            :min="1"
            :max="levels.length"
            :model-value="[levelIndex + 1]"
            :disabled="disabled"
            @update:model-value="previewFromKeyboard"
        >
            <SliderTrack />
            <SliderThumb
                as-child
                :aria-label="`${model.name} ${t('popup.modelDropdown.reasoning')}`"
                :aria-valuetext="levelLabel"
                aria-keyshortcuts="ArrowLeft ArrowRight Home End Enter"
            >
                <span class="sr-only" tabindex="-1" />
            </SliderThumb>
        </SliderRoot>
        <span
            v-if="adjustable && highlighted"
            class="t-progress pointer-events-none absolute inset-y-0 left-0 -z-10 rounded-control bg-model-picker-selection"
            :class="{
                invisible: !dragging && !keyboard,
                'group-hover/effort:visible': !keyboard,
            }"
            :style="{ width: `${effortFillWidth}%` }"
            data-effort-fill
        />
        <ModelLogo
            :model-id="model.modelId"
            :name="model.name"
            size="sm"
            class="pointer-events-none shrink-0"
            draggable="false"
        />
        <span class="flex min-w-0 flex-1 items-center">
            <span
                class="truncate"
                data-no-i18n="true"
                translate="no"
                data-focus-managed
                :role="adjustable ? undefined : 'option'"
                :aria-selected="adjustable ? undefined : current"
                tabindex="-1"
            >
                {{ model.name }}
            </span>
            <Tooltip as-child :text="favoriteTooltip" :delay="250">
                <Button
                    variant="quiet"
                    size="icon-sm"
                    class="shrink-0 transition-opacity group-hover/effort:pointer-events-auto group-hover/effort:opacity-100 disabled:opacity-0"
                    :class="
                        highlighted && keyboard
                            ? 'pointer-events-auto opacity-100'
                            : 'pointer-events-none opacity-0'
                    "
                    :aria-label="favoriteLabel"
                    :aria-keyshortcuts="
                        favoriteShortcut ? ariaShortcut(favoriteShortcut) : undefined
                    "
                    :aria-pressed="favorite"
                    :data-favorite-model="model.id"
                    tabindex="-1"
                    :disabled="disabled"
                    @focusin.stop
                    @pointerdown.stop
                    @click.stop="emit('favorite')"
                >
                    <AppIcon
                        name="bookmark"
                        class="size-3.5 text-search-control"
                        :class="{ 'fill-icon': favorite }"
                    />
                </Button>
            </Tooltip>
            <ModelTypeIcons :types="model.types" plain />
        </span>
        <span
            v-if="shortcut || level"
            class="flex w-18 shrink-0 justify-end text-compact font-medium whitespace-nowrap"
            :class="
                state === 'active'
                    ? 'text-text-heading'
                    : state === 'selected'
                      ? 'text-text-primary'
                      : 'text-text-secondary'
            "
        >
            <Keycap v-if="showShortcuts && shortcut" tone="subtle">{{ shortcutLabel }}</Keycap>
            <Tooltip
                v-else-if="adjustable && level"
                as-child
                :text="t('popup.modelDropdown.effortHelp')"
            >
                <span
                    data-effort-label
                    :class="state === 'active' ? 'font-semibold text-text-heading' : ''"
                >
                    {{ levelLabel }}
                </span>
            </Tooltip>
            <span
                v-else
                data-effort-label
                :class="state === 'active' ? 'font-semibold text-text-heading' : ''"
            >
                {{ levelLabel }}
            </span>
        </span>
    </ListRow>
</template>
