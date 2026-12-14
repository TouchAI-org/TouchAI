<script setup lang="ts">
    import { computed, onMounted, ref } from 'vue';

    import ActionButton from '@/components/ActionButton.vue';
    import AppIcon from '@/components/AppIcon.vue';
    import type { AppIconName } from '@/components/appIconMap';
    import { Button } from '@/components/ui/button';
    import { CopyButton } from '@/components/ui/copy-button';
    import type { ImageMargins, RegionRect } from '@/components/ui/image-generation/region';
    import type { RegionStroke } from '@/components/ui/image-generation/regionStrokes';
    import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
    import { MOTION_DURATIONS, MOTION_EASING_CSS } from '@/config/motion';
    import { t } from '@/i18n';
    import { formatFileSize } from '@/utils/fileSize';

    import { formatAspectRatio, formatImageFormat } from './imageInfo';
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
        fileName?: string;
        fileSize?: number;
        mediaType?: string;
        width?: number;
        height?: number;
        /** Current image of the gallery; omitted for a single image. */
        position?: { index: number; total: number };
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
            result: {
                mask?: Uint8Array;
                base?: Uint8Array;
                strokes?: RegionStroke[];
                expand?: RegionRect;
            },
            instruction: string,
        ];
    }>();

    const editor = ref<InstanceType<typeof ImagePreviewRegionEditor>>();
    const surface = ref<HTMLElement>();
    const portalTarget = ref<HTMLElement>();
    const infoTooltipOpen = ref(false);
    let previousSurfaceWidth = 0;
    let widthAnimation: Animation | undefined;

    const showEditingToolbar = computed(() => Boolean(props.editing || props.toolbarEditing));
    const displayName = computed(
        () =>
            (props.fileName || props.image?.name || '').trim() ||
            t('conversation.attachment.unnamedImage')
    );
    const resolvedResolution = computed(() => {
        if (props.resolution) return props.resolution;
        return props.width && props.height ? `${props.width} × ${props.height}` : undefined;
    });
    const formatLabel = computed(() => formatImageFormat(props.mediaType, displayName.value));
    const aspectRatioLabel = computed(() => {
        if (props.width && props.height) return formatAspectRatio(props.width, props.height);
        const dimensions = /^(\d+)\s*[×x]\s*(\d+)$/i.exec(props.resolution ?? '');
        return dimensions
            ? formatAspectRatio(Number(dimensions[1]), Number(dimensions[2]))
            : undefined;
    });
    const infoRows = computed(() => {
        const rows: { key: string; label: string; value: string }[] = [];
        if (resolvedResolution.value) {
            rows.push({
                key: 'resolution',
                label: t('imagePreview.resolution'),
                value: resolvedResolution.value,
            });
        }
        const fileSize = formatFileSize(props.fileSize);
        if (fileSize) {
            rows.push({ key: 'fileSize', label: t('imagePreview.fileSize'), value: fileSize });
        }
        if (formatLabel.value) {
            rows.push({
                key: 'format',
                label: t('imagePreview.format'),
                value: formatLabel.value,
            });
        }
        if (aspectRatioLabel.value) {
            rows.push({
                key: 'aspectRatio',
                label: t('imagePreview.aspectRatio'),
                value: aspectRatioLabel.value,
            });
        }
        return rows;
    });
    const hasToolbar = computed(() =>
        Boolean(
            showEditingToolbar.value || props.actions || displayName.value || infoRows.value.length
        )
    );
    const hasContent = computed(() => Boolean(hasToolbar.value || props.position));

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

    onMounted(() => {
        portalTarget.value = surface.value?.closest<HTMLElement>('.pswp') ?? undefined;
    });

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

    function openInfoTooltip() {
        infoTooltipOpen.value = true;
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
        class="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-2 px-4 pt-16 pb-4"
        @keydown.esc="onToolbarEscape"
    >
        <div
            v-if="position && position.total > 1 && !showEditingToolbar"
            data-image-preview-position
            role="img"
            :aria-label="`${position.index} / ${position.total}`"
            class="pointer-events-none flex max-w-64 flex-wrap items-center justify-center gap-1"
        >
            <span
                v-for="dot in position.total"
                :key="dot"
                data-image-preview-position-dot
                :data-active="dot === position.index ? '' : undefined"
                aria-hidden="true"
                class="size-1 rounded-full transition-colors"
                :class="dot === position.index ? 'bg-text-inverse' : 'bg-text-inverse/30'"
            />
        </div>
        <div
            v-if="hasToolbar"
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
                    <Tooltip v-model:open="infoTooltipOpen" :disable-closing-trigger="true">
                        <TooltipTrigger as-child>
                            <Button
                                variant="overlay"
                                size="icon-sm"
                                data-image-preview-info
                                :data-resolution="resolvedResolution"
                                :aria-label="t('imagePreview.info')"
                                @click.stop="openInfoTooltip"
                                @pointerdown.stop="openInfoTooltip"
                                @pointerup.stop
                            >
                                <AppIcon name="information-circle" class="size-3.5" />
                            </Button>
                        </TooltipTrigger>
                        <TooltipContent
                            side="top"
                            :to="portalTarget"
                            class="pointer-events-none w-64 p-3"
                            data-image-preview-info-tooltip
                        >
                            <div class="flex flex-col gap-2">
                                <p
                                    class="text-caption leading-4 font-medium break-all text-text-heading"
                                    data-image-preview-info-name
                                    data-no-i18n="true"
                                    translate="no"
                                >
                                    {{ displayName }}
                                </p>
                                <dl
                                    v-if="infoRows.length"
                                    class="hairline-t flex flex-col gap-1 pt-2 text-caption leading-4"
                                >
                                    <div
                                        v-for="row in infoRows"
                                        :key="row.key"
                                        class="flex items-baseline justify-between gap-3"
                                    >
                                        <dt class="shrink-0 text-text-tertiary">
                                            {{ row.label }}
                                        </dt>
                                        <dd
                                            class="min-w-0 truncate text-right text-text-heading tabular-nums"
                                        >
                                            {{ row.value }}
                                        </dd>
                                    </div>
                                </dl>
                            </div>
                        </TooltipContent>
                    </Tooltip>
                </div>
            </Transition>
        </div>
    </div>
</template>
