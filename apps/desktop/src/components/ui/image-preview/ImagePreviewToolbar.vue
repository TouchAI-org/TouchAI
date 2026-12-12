<script setup lang="ts">
    import { computed, ref } from 'vue';

    import ActionButton from '@/components/ActionButton.vue';
    import AppIcon from '@/components/AppIcon.vue';
    import type { AppIconName } from '@/components/appIconMap';
    import { CopyButton } from '@/components/ui/copy-button';
    import type { ImageMargins } from '@/components/ui/image-generation/region';
    import type { RegionStroke } from '@/components/ui/image-generation/regionStrokes';
    import { MOTION_DURATIONS, MOTION_EASING_CSS } from '@/config/motion';
    import { t } from '@/i18n';

    import ImagePreviewRegionEditor, {
        type AnnotationTool,
        type RegionEditMode,
    } from './ImagePreviewRegionEditor.vue';

    const props = defineProps<{
        imageKey?: number;
        actions?: {
            copy(): Promise<boolean>;
            save(): Promise<boolean>;
            reference?: () => void;
        };
        /** Opens region editing on the enlarged image. */
        edit?: () => void;
        resolution?: string;
        /** Current image of the gallery, such as `1 / 4`; omitted for a single image. */
        position?: string;
        /** Whether the enlarged image is currently in region-editing mode. */
        editing?: boolean;
        /** Whether the bottom pill should already show editing tools (e.g. during initial zoom-in). */
        toolbarEditing?: boolean;
        /** Active image source for in-place region editing. */
        image?: {
            src: string;
            name: string;
            width?: number;
            height?: number;
            initialStrokes?: RegionStroke[];
        };
    }>();

    const emit = defineEmits<{
        cancelEdit: [];
        closePreview: [];
        editorReady: [];
        applyEdit: [
            result: { mask?: Uint8Array; base?: Uint8Array; strokes?: RegionStroke[] },
            instruction: string,
        ];
    }>();

    const editor = ref<InstanceType<typeof ImagePreviewRegionEditor>>();
    const surface = ref<HTMLElement>();
    let previousSurfaceWidth = 0;
    let widthAnimation: Animation | undefined;

    const showEditingToolbar = computed(() => Boolean(props.editing || props.toolbarEditing));
    const hasContent = computed(() =>
        Boolean(showEditingToolbar.value || props.actions || props.resolution || props.position)
    );

    const modeItems: ReadonlyArray<{
        value: RegionEditMode;
        icon: AppIconName;
        labelKey:
            | 'imageEdit.replace'
            | 'imageEdit.remove'
            | 'imageEdit.expand'
            | 'imageEdit.annotate';
    }> = [
        { value: 'replace', icon: 'wand-sparkles', labelKey: 'imageEdit.replace' },
        { value: 'remove', icon: 'delete', labelKey: 'imageEdit.remove' },
        { value: 'expand', icon: 'expand', labelKey: 'imageEdit.expand' },
        { value: 'annotate', icon: 'pen-tool', labelKey: 'imageEdit.annotate' },
    ];

    const annotationTools: ReadonlyArray<{
        value: AnnotationTool;
        icon: AppIconName;
        labelKey: 'imageEdit.circle' | 'imageEdit.arrow' | 'imageEdit.line' | 'imageEdit.text';
    }> = [
        { value: 'circle', icon: 'circle', labelKey: 'imageEdit.circle' },
        { value: 'arrow', icon: 'arrow-up-right', labelKey: 'imageEdit.arrow' },
        { value: 'line', icon: 'edit', labelKey: 'imageEdit.line' },
        { value: 'text', icon: 'type', labelKey: 'imageEdit.text' },
    ];

    const annotationColors = ['#ef4444', '#facc15', '#ffffff', '#18181b'] as const;

    const edgeItems: ReadonlyArray<{ edge: keyof ImageMargins; icon: AppIconName }> = [
        { edge: 'left', icon: 'arrow-left' },
        { edge: 'right', icon: 'arrow-right' },
        { edge: 'top', icon: 'arrow-up' },
        { edge: 'bottom', icon: 'arrow-down' },
    ];

    const brushProgress = computed(() => {
        const value = editor.value?.brush ?? 18;
        return ((value - 2) / 70) * 100;
    });

    function prefersReducedMotion() {
        return (
            document.documentElement.hasAttribute('data-reduced-motion') ||
            window.matchMedia('(prefers-reduced-motion: reduce)').matches
        );
    }

    function captureSurfaceWidth() {
        previousSurfaceWidth = surface.value?.offsetWidth ?? 0;
    }

    function animateSurfaceWidth() {
        const element = surface.value;
        const from = previousSurfaceWidth;
        previousSurfaceWidth = 0;
        if (!element || !from || prefersReducedMotion() || typeof element.animate !== 'function')
            return;
        widthAnimation?.cancel();
        const to = element.offsetWidth;
        if (!to || Math.abs(to - from) < 1) return;
        widthAnimation = element.animate([{ width: `${from}px` }, { width: `${to}px` }], {
            duration: MOTION_DURATIONS.fast,
            easing: MOTION_EASING_CSS.enter,
        });
    }

    function onBrushInput(event: Event) {
        const value = Number((event.target as HTMLInputElement).value);
        if (Number.isFinite(value)) editor.value?.setBrush(value);
    }

    function onToolbarEscape(event: KeyboardEvent) {
        if (!props.editing) return;
        event.stopPropagation();
        event.preventDefault();
        emit('cancelEdit');
    }
</script>

<template>
    <ImagePreviewRegionEditor
        v-if="editing && image"
        ref="editor"
        :src="image.src"
        :name="image.name"
        :width="image.width"
        :height="image.height"
        :initial-strokes="image.initialStrokes"
        @close="emit('cancelEdit')"
        @close-preview="emit('closePreview')"
        @ready="emit('editorReady')"
        @apply="(result, instruction) => emit('applyEdit', result, instruction)"
    />

    <div
        v-if="hasContent"
        data-image-preview-toolbar
        class="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end justify-center px-4 pt-16 pb-4"
        @keydown.esc="onToolbarEscape"
    >
        <div
            ref="surface"
            data-image-preview-toolbar-surface
            class="pointer-events-auto flex max-w-full items-center justify-center overflow-hidden rounded-full p-1"
        >
            <Transition
                name="toolbar-tools"
                mode="out-in"
                @before-leave="captureSurfaceWidth"
                @enter="animateSurfaceWidth"
            >
                <div
                    v-if="showEditingToolbar"
                    key="editing"
                    data-region-toolbar
                    class="flex items-center justify-center gap-1 whitespace-nowrap"
                >
                    <div
                        role="group"
                        :aria-label="t('imageEdit.title')"
                        class="flex items-center gap-1"
                    >
                        <button
                            v-for="item in modeItems"
                            :key="item.value"
                            type="button"
                            data-toolbar-icon-btn
                            :aria-pressed="(editor?.mode ?? 'replace') === item.value"
                            :aria-label="t(item.labelKey)"
                            :title="t(item.labelKey)"
                            @click="editor?.chooseMode(item.value)"
                        >
                            <AppIcon :name="item.icon" class="size-3.5" />
                        </button>
                    </div>

                    <span aria-hidden="true" class="mx-0.5 h-4 w-px bg-text-inverse/20" />

                    <Transition
                        name="toolbar-tools"
                        mode="out-in"
                        @before-leave="captureSurfaceWidth"
                        @enter="animateSurfaceWidth"
                    >
                        <div
                            v-if="(editor?.mode ?? 'replace') === 'expand'"
                            key="expand"
                            class="flex items-center gap-1"
                        >
                            <button
                                v-for="item in edgeItems"
                                :key="item.edge"
                                type="button"
                                data-toolbar-icon-btn
                                :disabled="!editor?.initialized"
                                :aria-pressed="Boolean(editor?.margins[item.edge])"
                                :aria-label="t(`imageEdit.${item.edge}`)"
                                :title="t(`imageEdit.${item.edge}`)"
                                @click="editor?.toggleEdge(item.edge)"
                            >
                                <AppIcon :name="item.icon" class="size-3.5" />
                            </button>
                            <output
                                v-if="editor"
                                class="px-1.5 font-mono text-caption text-text-inverse/80 tabular-nums"
                            >
                                {{ editor.bounds.width }} × {{ editor.bounds.height }}
                            </output>
                        </div>
                        <div
                            v-else-if="(editor?.mode ?? 'replace') === 'annotate'"
                            key="annotate"
                            class="flex items-center gap-1"
                        >
                            <button
                                v-for="tool in annotationTools"
                                :key="tool.value"
                                type="button"
                                data-toolbar-icon-btn
                                :aria-pressed="(editor?.annotationTool ?? 'circle') === tool.value"
                                :aria-label="t(tool.labelKey)"
                                :title="t(tool.labelKey)"
                                @click="editor?.setAnnotationTool(tool.value)"
                            >
                                <AppIcon :name="tool.icon" class="size-3.5" />
                            </button>
                            <span aria-hidden="true" class="mx-0.5 h-4 w-px bg-text-inverse/20" />
                            <div class="flex items-center gap-2 px-1.5">
                                <button
                                    v-for="color in annotationColors"
                                    :key="color"
                                    type="button"
                                    data-toolbar-color-dot
                                    :aria-pressed="(editor?.annotationColor ?? '#ef4444') === color"
                                    :aria-label="color"
                                    :style="{ backgroundColor: color }"
                                    @click="editor?.setAnnotationColor(color)"
                                />
                            </div>
                            <button
                                type="button"
                                data-toolbar-icon-btn
                                :disabled="!(editor?.canUndo ?? false)"
                                :aria-label="t('imageEdit.undo')"
                                :title="t('imageEdit.undo')"
                                @click="editor?.undo()"
                            >
                                <AppIcon name="undo" class="size-3.5" />
                            </button>
                        </div>
                        <div v-else key="paint" class="flex items-center gap-1">
                            <button
                                type="button"
                                data-toolbar-icon-btn
                                :aria-pressed="!(editor?.erasing ?? false)"
                                :aria-label="t('imageEdit.paint')"
                                :title="t('imageEdit.paint')"
                                @click="editor?.setErasing(false)"
                            >
                                <AppIcon name="brush" class="size-3.5" />
                            </button>
                            <button
                                type="button"
                                data-toolbar-icon-btn
                                :aria-pressed="Boolean(editor?.erasing)"
                                :aria-label="t('imageEdit.eraseSelection')"
                                :title="t('imageEdit.eraseSelection')"
                                @click="editor?.setErasing(true)"
                            >
                                <AppIcon name="eraser" class="size-3.5" />
                            </button>
                            <label class="flex items-center px-1" :title="t('imageEdit.width')">
                                <span class="sr-only">{{ t('imageEdit.width') }}</span>
                                <input
                                    :value="editor?.brush ?? 18"
                                    type="range"
                                    min="2"
                                    max="72"
                                    data-region-brush
                                    class="w-18"
                                    :style="{ '--brush-progress': `${brushProgress}%` }"
                                    :aria-label="t('imageEdit.width')"
                                    @input="onBrushInput"
                                />
                            </label>
                            <button
                                type="button"
                                data-toolbar-icon-btn
                                :disabled="!(editor?.strokes ?? 0)"
                                :aria-label="t('imageEdit.undo')"
                                :title="t('imageEdit.undo')"
                                @click="editor?.undo()"
                            >
                                <AppIcon name="undo" class="size-3.5" />
                            </button>
                        </div>
                    </Transition>

                    <span aria-hidden="true" class="mx-0.5 h-4 w-px bg-text-inverse/20" />

                    <button
                        type="button"
                        data-toolbar-icon-btn
                        :aria-label="t('common.cancel')"
                        :title="t('common.cancel')"
                        @click="emit('cancelEdit')"
                    >
                        <AppIcon name="x" class="size-3.5" />
                    </button>
                    <button
                        type="button"
                        data-toolbar-confirm-btn
                        :disabled="!editor?.canApply"
                        :aria-label="t('imageEdit.apply')"
                        :title="t('imageEdit.apply')"
                        @click="editor?.apply()"
                    >
                        <AppIcon name="check" class="size-3.5" />
                    </button>
                </div>

                <div
                    v-else
                    key="preview"
                    class="flex items-center justify-center gap-1 whitespace-nowrap"
                >
                    <template v-if="actions">
                        <div data-image-preview-copy>
                            <CopyButton
                                :key="imageKey"
                                appearance="overlay"
                                :copy="actions.copy"
                                :copy-label="t('imageEdit.copy')"
                                :copied-label="t('common.copied')"
                                icon-class="size-3.5"
                            />
                        </div>
                        <div data-image-preview-save>
                            <ActionButton
                                icon="download"
                                appearance="overlay"
                                :handler="actions.save"
                                :aria-label="t('imageEdit.export')"
                            />
                        </div>
                        <div v-if="actions.reference" data-image-preview-reference>
                            <ActionButton
                                icon="image"
                                appearance="overlay"
                                :handler="actions.reference"
                                :aria-label="t('imageEdit.useReference')"
                            />
                        </div>
                        <div v-if="edit" data-image-preview-edit>
                            <ActionButton
                                icon="edit"
                                appearance="overlay"
                                :handler="edit"
                                :aria-label="t('imageEdit.title')"
                            />
                        </div>
                    </template>
                    <template v-if="resolution">
                        <span
                            v-if="actions"
                            aria-hidden="true"
                            class="mx-1 h-4 w-px bg-text-inverse/20"
                        />
                        <!-- The next divider already provides the gap when a position follows. -->
                        <span
                            data-image-preview-resolution
                            class="font-mono text-caption text-text-inverse/80 tabular-nums"
                            :class="[actions ? '' : 'pl-2', position ? 'pr-0' : 'pr-2']"
                        >
                            {{ resolution }}
                        </span>
                    </template>
                    <template v-if="position">
                        <span
                            v-if="actions || resolution"
                            aria-hidden="true"
                            class="mx-1 h-4 w-px bg-text-inverse/20"
                        />
                        <span
                            data-image-preview-position
                            class="font-mono text-caption text-text-inverse/80 tabular-nums"
                            :class="actions || resolution ? 'pr-2' : 'px-2'"
                        >
                            {{ position }}
                        </span>
                    </template>
                </div>
            </Transition>
        </div>
    </div>
</template>
