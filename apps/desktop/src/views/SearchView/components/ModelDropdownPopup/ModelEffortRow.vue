<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { type ModelSpeedMode, type SelectableReasoningLevel } from '@touchai/models/contracts';
    import { SliderRoot, SliderThumb, SliderTrack } from 'reka-ui';
    import { computed, ref } from 'vue';

    import { Button } from '@/components/ui/button';
    import { Keycap } from '@/components/ui/keycap';
    import { ListRow } from '@/components/ui/list-row';
    import { t } from '@/i18n';
    import { formatShortcutForDisplay } from '@/utils/shortcuts';

    import type { ModelDropdownItem } from '../../types';
    import PickerLogo from './PickerLogo.vue';

    const props = defineProps<{
        model: ModelDropdownItem;
        index: number;
        current: boolean;
        highlighted: boolean;
        favorite: boolean;
        keyboard: boolean;
        disabled: boolean;
        shortcut: string | null;
        level?: SelectableReasoningLevel;
        speed: ModelSpeedMode;
    }>();
    const emit = defineEmits<{
        highlight: [source: 'pointer' | 'keyboard'];
        preview: [level?: SelectableReasoningLevel, speed?: ModelSpeedMode, anchor?: number];
        select: [level?: SelectableReasoningLevel, close?: boolean, speed?: ModelSpeedMode];
        favorite: [];
    }>();
    const levels = computed(() => props.model.reasoningLevels ?? []);
    const adjustable = computed(() => levels.value.length > 1);
    const canAccelerate = computed(() => props.model.speedModes?.includes('fast'));
    const levelIndex = computed(() => Math.max(0, levels.value.indexOf(props.level ?? 'off')));
    const state = computed(() =>
        props.current ? 'selected' : props.highlighted ? 'active' : 'default'
    );
    const shortcutLabel = computed(() => formatShortcutForDisplay(props.shortcut));
    const levelLabel = computed(() =>
        props.level ? t(`popup.modelDropdown.level.${props.level}`) : ''
    );
    const fast = computed(() => canAccelerate.value && props.speed === 'fast');
    const dragging = ref(false);
    let start:
        | {
              pointer: number;
              left: number;
              top: number;
              width: number;
              level: number;
              speed: ModelSpeedMode;
          }
        | undefined;
    let ignoreClick = false;

    function beginGesture(event: PointerEvent) {
        if (props.disabled || event.button !== 0 || start) return;
        ignoreClick = false;
        emit('highlight', 'pointer');
        if (!adjustable.value && !canAccelerate.value) return;
        const row = event.currentTarget as HTMLElement;
        const bounds = row.getBoundingClientRect();
        start = {
            pointer: event.pointerId,
            left: event.clientX,
            top: event.clientY,
            width: bounds.width,
            level: levelIndex.value,
            speed: props.speed,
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
        const vertical = event.clientY - start.top;
        if (!dragging.value && Math.max(Math.abs(horizontal), Math.abs(vertical)) < 4) return;
        dragging.value = true;
        const delta = Math.round((horizontal * levels.value.length) / start.width);
        const next = Math.max(0, Math.min(levels.value.length - 1, start.level + delta));
        const speed =
            canAccelerate.value && Math.abs(vertical) >= 20
                ? vertical < 0
                    ? 'fast'
                    : 'standard'
                : start.speed;
        emit(
            'preview',
            levels.value[next],
            canAccelerate.value && Math.abs(vertical) >= 10 ? speed : undefined,
            event.clientX
        );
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
        dragging.value = false;
        ignoreClick = true;
        emit('select', props.level, false, props.speed);
        emit('preview');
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
    <div class="group relative shrink-0">
        <ListRow
            :as="adjustable ? 'div' : 'button'"
            :role="adjustable ? 'group' : 'option'"
            :state="state"
            :aria-label="`${model.name}, ${model.providerName}`"
            :aria-selected="adjustable ? undefined : current"
            :aria-current="current || undefined"
            :aria-keyshortcuts="shortcut ? `Control+${index + 1} Meta+${index + 1}` : undefined"
            :tabindex="adjustable ? undefined : highlighted ? 0 : -1"
            :disabled="disabled"
            :data-model-id="model.id"
            :data-model-index="index"
            :data-highlighted="highlighted"
            :data-effort-slider="adjustable || undefined"
            :data-effort="level"
            :data-fast="fast || undefined"
            class="model-dropdown-row t-dropdown-option relative isolate h-9.5 cursor-pointer touch-none items-center overflow-hidden rounded-badge px-2 py-0 font-sans text-base outline-none select-none focus-within:underline"
            @focusin="emit('highlight', 'keyboard')"
            @pointerdown="beginGesture"
            @pointermove="moveGesture"
            @pointerup="endGesture"
            @pointercancel="cancelGesture"
            @lostpointercapture="cancelGesture"
            @keydown.esc="cancelGesture"
            @click="selectAtPosition"
        >
            <span
                v-if="adjustable"
                class="t-progress pointer-events-none absolute inset-y-0 left-0 -z-10 overflow-hidden rounded-badge text-effort"
                :style="{ width: `${((levelIndex + 1) / levels.length) * 100}%` }"
                data-effort-fill
            >
                <span
                    class="absolute inset-0 bg-current"
                    :class="
                        dragging
                            ? 'opacity-20'
                            : current || highlighted
                              ? 'opacity-15'
                              : 'opacity-7'
                    "
                />
                <span v-if="fast" class="t-speed-stripes absolute inset-0 opacity-10" />
                <span
                    class="absolute inset-y-1.5 right-0 w-0.5 rounded-full bg-current"
                    :class="current || highlighted ? 'opacity-90' : 'opacity-35'"
                />
            </span>
            <SliderRoot
                v-if="adjustable"
                class="pointer-events-none absolute inset-0"
                :min="1"
                :max="levels.length"
                :model-value="[levelIndex + 1]"
                :disabled="disabled"
                @update:model-value="previewFromKeyboard"
            >
                <SliderTrack />
                <SliderThumb
                    :aria-label="`${model.name} ${t('popup.modelDropdown.reasoning')}`"
                    :aria-valuetext="levelLabel"
                    aria-keyshortcuts="ArrowLeft ArrowRight Home End Enter"
                    class="sr-only"
                />
            </SliderRoot>
            <PickerLogo :model-id="model.modelId" :name="model.name" />
            <span
                class="flex min-w-0 flex-1 items-center gap-1.5"
                data-no-i18n="true"
                translate="no"
            >
                <span class="truncate">{{ model.name }}</span>
                <AppIcon
                    v-if="fast"
                    name="zap"
                    class="size-3.5 shrink-0 fill-icon text-text-secondary"
                    :aria-label="t('popup.modelDropdown.speed.fast')"
                />
            </span>
            <Keycap v-if="keyboard && shortcut" tone="subtle">{{ shortcutLabel }}</Keycap>
            <span class="mr-9 shrink-0 text-right text-compact font-medium text-effort">
                {{ levelLabel }}
            </span>
        </ListRow>
        <Button
            variant="quiet"
            size="icon-sm"
            class="absolute top-1/2 right-2 -translate-y-1/2 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
            :class="{ 'opacity-0': !current && !highlighted && !favorite }"
            :aria-label="t('popup.modelDropdown.favorite', { model: model.name })"
            :aria-pressed="favorite"
            :data-favorite-model="model.id"
            :disabled="disabled"
            @click="emit('favorite')"
        >
            <AppIcon name="star" class="size-3.5" :class="{ 'fill-icon': favorite }" />
        </Button>
    </div>
</template>
