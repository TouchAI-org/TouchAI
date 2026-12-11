<script setup lang="ts">
    import SignaturePad from 'signature_pad';
    import {
        computed,
        nextTick,
        onMounted,
        onScopeDispose,
        reactive,
        ref,
        useId,
        watch,
    } from 'vue';

    import {
        createRegionEdit,
        expandedImageBounds,
        type ImageMargins,
    } from '@/components/ui/image-generation/region';
    import type { RegionStroke } from '@/components/ui/image-generation/regionStrokes';
    import { t } from '@/i18n';

    export type RegionEditMode = 'replace' | 'remove' | 'expand' | 'annotate';
    export type AnnotationTool = 'circle' | 'arrow' | 'line' | 'text';

    type Annotation =
        | { kind: 'circle'; x1: number; y1: number; x2: number; y2: number; color: string }
        | { kind: 'arrow'; x1: number; y1: number; x2: number; y2: number; color: string }
        | { kind: 'line'; points: Array<{ x: number; y: number }>; color: string }
        | { kind: 'text'; x: number; y: number; text: string; color: string };

    /*
     * Painting surface for in-place region editing and visual annotations on the
     * preview scrim. Controls live in the shared preview toolbar pill so entering
     * edit mode morphs the existing toolbar instead of introducing a second surface.
     */
    const props = defineProps<{
        src: string;
        name: string;
        width?: number;
        height?: number;
        initialStrokes?: RegionStroke[];
    }>();
    const emit = defineEmits<{
        close: [];
        closePreview: [];
        ready: [];
        apply: [
            result: { mask?: Uint8Array; base?: Uint8Array; strokes?: RegionStroke[] },
            instruction: string,
        ];
    }>();

    const original = ref<HTMLImageElement>();
    const canvas = ref<HTMLCanvasElement>();
    const annotationCanvas = ref<HTMLCanvasElement>();
    const textInput = ref<HTMLInputElement>();
    const root = ref<HTMLElement>();
    const stageWrap = ref<HTMLElement>();
    let backdropPointerDown = false;
    const stageViewport = reactive({ width: 0, height: 0 });
    const dimensions = ref({
        width: props.width && props.width > 0 ? props.width : 1,
        height: props.height && props.height > 0 ? props.height : 1,
    });
    const margins = reactive<ImageMargins>({ left: 0, top: 0, right: 0, bottom: 0 });
    const edges = ['left', 'right', 'top', 'bottom'] as const;
    const bounds = computed(() =>
        expandedImageBounds(dimensions.value.width, dimensions.value.height, margins)
    );
    /*
     * Fit the stage to the available viewport by exact aspect ratio so neither short
     * windows nor expanded edges can squash the image or paint canvas.
     */
    const stageStyle = computed(() => {
        const { width: bw, height: bh } = bounds.value;
        const { width: vw, height: vh } = stageViewport;
        if (!vw || !vh || !bw || !bh) {
            return {
                aspectRatio: `${bw} / ${bh}`,
                maxWidth: '100%',
                maxHeight: '100%',
                visibility: 'hidden' as const,
            };
        }
        const scale = Math.min(vw / bw, vh / bh);
        return {
            width: `${Math.max(1, bw * scale)}px`,
            height: `${Math.max(1, bh * scale)}px`,
        };
    });
    const originStyle = computed(() => ({
        left: `${(bounds.value.x / bounds.value.width) * 100}%`,
        top: `${(bounds.value.y / bounds.value.height) * 100}%`,
        width: `${(dimensions.value.width / bounds.value.width) * 100}%`,
        height: `${(dimensions.value.height / bounds.value.height) * 100}%`,
    }));
    const mode = ref<RegionEditMode>('replace');
    const modes: readonly RegionEditMode[] = ['replace', 'remove', 'expand', 'annotate'];
    const annotationTool = ref<AnnotationTool>('circle');
    const annotationColor = ref('#ef4444');
    let userPickedTextColor = false;
    const annotations = ref<Annotation[]>([]);
    const draftAnnotation = ref<Annotation | null>(null);
    const pendingText = ref<{ x: number; y: number; value: string; editIndex?: number } | null>(
        null
    );
    const erasing = ref(false);
    const brush = ref(18);
    const brushKeysId = useId();
    const annotationFontSize = computed(() => {
        const { width: bw, height: bh } = bounds.value;
        const { width: vw, height: vh } = stageViewport;
        if (!vw || !vh || !bw || !bh) return 18;
        const scale = Math.min(vw / bw, vh / bh);
        return Math.max(16, Math.round(Math.min(bw * scale, bh * scale) * 0.042));
    });
    const cursor = reactive({ x: 0.5, y: 0.5 });
    const painted = ref(false);
    const strokes = ref(0);
    const initialized = ref(false);
    const exporting = ref(false);
    const error = ref('');
    const canUndo = computed(() =>
        mode.value === 'annotate' ? annotations.value.length > 0 : strokes.value > 0
    );
    const canApply = computed(
        () =>
            initialized.value &&
            !exporting.value &&
            (mode.value === 'expand'
                ? edges.some((edge) => margins[edge] > 0)
                : mode.value === 'annotate'
                  ? annotations.value.length > 0
                  : painted.value)
    );
    let pad: SignaturePad | undefined;
    let observer: ResizeObserver | undefined;
    let stageObserver: ResizeObserver | undefined;
    let stageFrame = 0;
    let canvasFrame = 0;

    function measureStageViewport(entry?: ResizeObserverEntry) {
        const wrap = stageWrap.value;
        if (!wrap) return;
        const width = entry ? entry.contentRect.width : wrap.clientWidth;
        const height = entry ? entry.contentRect.height : wrap.clientHeight;
        if (stageViewport.width === width && stageViewport.height === height) return;
        stageViewport.width = width;
        stageViewport.height = height;
    }

    onMounted(() => {
        // The preview actions leave while editing, so keep keys (Escape) reachable.
        root.value?.focus({ preventScroll: true });
        measureStageViewport();
        stageObserver = new ResizeObserver((entries) => {
            const entry = entries[0];
            window.cancelAnimationFrame(stageFrame);
            stageFrame = window.requestAnimationFrame(() => measureStageViewport(entry));
        });
        if (stageWrap.value) stageObserver.observe(stageWrap.value);
        observer = new ResizeObserver(() => {
            window.cancelAnimationFrame(canvasFrame);
            canvasFrame = window.requestAnimationFrame(resize);
        });
        if (canvas.value) observer.observe(canvas.value);
    });
    onScopeDispose(() => {
        window.cancelAnimationFrame(stageFrame);
        window.cancelAnimationFrame(canvasFrame);
        stageObserver?.disconnect();
        observer?.disconnect();
        pad?.removeEventListener('endStroke', updateSelection);
        pad?.off();
    });
    function resize() {
        const surface = canvas.value;
        if (!surface || !pad) return;
        const width = surface.clientWidth,
            height = surface.clientHeight;
        if (!width || !height) return;
        const dpr = Math.max(1, window.devicePixelRatio || 1);
        const pixelWidth = Math.round(width * dpr);
        const pixelHeight = Math.round(height * dpr);
        if (pixelWidth === surface.width && pixelHeight === surface.height) {
            renderAnnotations();
            return;
        }
        const prevWidth = surface.width / dpr || width;
        const prevHeight = surface.height / dpr || height;
        const scale = width / prevWidth;
        const groups = pad.toData();
        const data = groups.map((group) => ({
            ...group,
            minWidth: group.minWidth * scale,
            maxWidth: group.maxWidth * scale,
            dotSize: group.dotSize * scale,
            points: group.points.map((point) => ({
                ...point,
                x: point.x * scale,
                y: (point.y * height) / prevHeight,
            })),
        }));
        surface.width = pixelWidth;
        surface.height = pixelHeight;
        surface.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
        pad.fromData(data);
        renderAnnotations();
    }
    function drawAnnotation(
        ctx: CanvasRenderingContext2D,
        item: Annotation,
        width: number,
        height: number
    ) {
        const unit = Math.max(2, Math.min(width, height) * 0.006);
        ctx.save();
        ctx.strokeStyle = item.color;
        ctx.fillStyle = item.color;
        ctx.lineWidth = unit;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (item.kind === 'circle') {
            const cx = ((item.x1 + item.x2) / 2) * width;
            const cy = ((item.y1 + item.y2) / 2) * height;
            const rx = Math.abs(item.x2 - item.x1) * width * 0.5;
            const ry = Math.abs(item.y2 - item.y1) * height * 0.5;
            if (rx > 1 || ry > 1) {
                ctx.beginPath();
                ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
                ctx.stroke();
            }
        } else if (item.kind === 'arrow') {
            const x1 = item.x1 * width;
            const y1 = item.y1 * height;
            const x2 = item.x2 * width;
            const y2 = item.y2 * height;
            const length = Math.hypot(x2 - x1, y2 - y1);
            const angle = Math.atan2(y2 - y1, x2 - x1);
            const head = Math.max(12, unit * 4.2);
            const shaftEnd = Math.max(0, length - head * 0.72);
            if (shaftEnd > 0) {
                ctx.beginPath();
                ctx.moveTo(x1, y1);
                ctx.lineTo(x1 + shaftEnd * Math.cos(angle), y1 + shaftEnd * Math.sin(angle));
                ctx.stroke();
            }
            ctx.beginPath();
            ctx.moveTo(x2, y2);
            ctx.lineTo(
                x2 - head * Math.cos(angle - Math.PI / 6),
                y2 - head * Math.sin(angle - Math.PI / 6)
            );
            ctx.lineTo(
                x2 - head * Math.cos(angle + Math.PI / 6),
                y2 - head * Math.sin(angle + Math.PI / 6)
            );
            ctx.closePath();
            ctx.fill();
        } else if (item.kind === 'line') {
            if (item.points.length > 1) {
                ctx.beginPath();
                ctx.moveTo(item.points[0]!.x * width, item.points[0]!.y * height);
                for (let i = 1; i < item.points.length; i++) {
                    ctx.lineTo(item.points[i]!.x * width, item.points[i]!.y * height);
                }
                ctx.stroke();
            }
        } else if (item.kind === 'text' && item.text.trim()) {
            const fontSize = Math.max(16, Math.round(Math.min(width, height) * 0.042));
            ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
            ctx.textBaseline = 'top';
            const x = item.x * width;
            const y = item.y * height;
            ctx.shadowColor =
                item.color === '#18181b' ? 'rgba(255, 255, 255, 0.7)' : 'rgba(0, 0, 0, 0.55)';
            ctx.shadowBlur = Math.max(2, fontSize * 0.12);
            ctx.shadowOffsetY = 1;
            ctx.fillStyle = item.color;
            ctx.fillText(item.text, x, y);
        }
        ctx.restore();
    }
    function renderAnnotations() {
        const layer = annotationCanvas.value;
        if (!layer) return;
        const width = layer.clientWidth;
        const height = layer.clientHeight;
        if (!width || !height) return;
        const dpr = Math.max(1, window.devicePixelRatio || 1);
        const pixelWidth = Math.round(width * dpr);
        const pixelHeight = Math.round(height * dpr);
        if (layer.width !== pixelWidth || layer.height !== pixelHeight) {
            layer.width = pixelWidth;
            layer.height = pixelHeight;
        }
        const ctx = layer.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);
        for (let i = 0; i < annotations.value.length; i++) {
            if (pendingText.value?.editIndex === i) continue;
            drawAnnotation(ctx, annotations.value[i]!, width, height);
        }
        if (draftAnnotation.value) drawAnnotation(ctx, draftAnnotation.value, width, height);
    }
    watch([annotations, draftAnnotation, pendingText], renderAnnotations, { deep: true });
    function findTextAnnotationAt(point: { x: number; y: number }): number {
        const layer = annotationCanvas.value;
        if (!layer) return -1;
        const width = layer.clientWidth;
        const height = layer.clientHeight;
        const ctx = layer.getContext('2d');
        if (!ctx || !width || !height) return -1;
        const fontSize = Math.max(16, Math.round(Math.min(width, height) * 0.042));
        ctx.save();
        ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
        const px = point.x * width;
        const py = point.y * height;
        let hit = -1;
        for (let i = annotations.value.length - 1; i >= 0; i--) {
            const item = annotations.value[i]!;
            if (item.kind !== 'text') continue;
            const left = item.x * width - 4;
            const top = item.y * height - 4;
            const textWidth = ctx.measureText(item.text).width;
            if (
                px >= left &&
                px <= left + textWidth + 12 &&
                py >= top &&
                py <= top + fontSize * 1.4
            ) {
                hit = i;
                break;
            }
        }
        ctx.restore();
        return hit;
    }
    function normalizedPoint(event: PointerEvent) {
        const layer = annotationCanvas.value;
        if (!layer) return null;
        const rect = layer.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        return {
            x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
            y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
        };
    }
    function commitPendingText() {
        const entry = pendingText.value;
        pendingText.value = null;
        if (!entry) return;
        const text = entry.value.trim();
        if (entry.editIndex !== undefined) {
            if (text) {
                annotations.value[entry.editIndex] = {
                    kind: 'text',
                    x: entry.x,
                    y: entry.y,
                    text,
                    color: annotationColor.value,
                };
            } else {
                annotations.value.splice(entry.editIndex, 1);
            }
            renderAnnotations();
            return;
        }
        if (text) {
            annotations.value.push({
                kind: 'text',
                x: entry.x,
                y: entry.y,
                text,
                color: annotationColor.value,
            });
            renderAnnotations();
        }
    }
    function onAnnotationPointerDown(event: PointerEvent) {
        if (event.button !== 0 || mode.value !== 'annotate') return;
        const point = normalizedPoint(event);
        if (!point) return;
        if (annotationTool.value === 'text') {
            // Prevent the root container from stealing focus after the pointer event,
            // which would immediately blur and dismiss the new text input.
            event.preventDefault();
            event.stopPropagation();
            commitPendingText();
            const hit = findTextAnnotationAt(point);
            if (hit >= 0) {
                const existing = annotations.value[hit]!;
                if (existing.kind === 'text') {
                    annotationColor.value = existing.color;
                    pendingText.value = {
                        x: existing.x,
                        y: existing.y,
                        value: existing.text,
                        editIndex: hit,
                    };
                    void nextTick(() => {
                        textInput.value?.focus({ preventScroll: true });
                        textInput.value?.select();
                    });
                    return;
                }
            }
            pendingText.value = { x: point.x, y: point.y, value: '' };
            void nextTick(() => textInput.value?.focus({ preventScroll: true }));
            return;
        }
        commitPendingText();
        (event.currentTarget as HTMLElement)?.setPointerCapture(event.pointerId);
        if (annotationTool.value === 'circle') {
            draftAnnotation.value = {
                kind: 'circle',
                x1: point.x,
                y1: point.y,
                x2: point.x,
                y2: point.y,
                color: annotationColor.value,
            };
        } else if (annotationTool.value === 'arrow') {
            draftAnnotation.value = {
                kind: 'arrow',
                x1: point.x,
                y1: point.y,
                x2: point.x,
                y2: point.y,
                color: annotationColor.value,
            };
        } else if (annotationTool.value === 'line') {
            draftAnnotation.value = {
                kind: 'line',
                points: [point],
                color: annotationColor.value,
            };
        }
    }
    function onAnnotationPointerMove(event: PointerEvent) {
        if (!draftAnnotation.value) return;
        const point = normalizedPoint(event);
        if (!point) return;
        const draft = draftAnnotation.value;
        if (draft.kind === 'circle' || draft.kind === 'arrow') {
            draft.x2 = point.x;
            draft.y2 = point.y;
        } else if (draft.kind === 'line') {
            draft.points.push(point);
        }
        renderAnnotations();
    }
    function onAnnotationPointerUp() {
        const draft = draftAnnotation.value;
        if (!draft) return;
        draftAnnotation.value = null;
        const valid =
            draft.kind === 'line'
                ? draft.points.length > 1
                : draft.kind === 'circle' || draft.kind === 'arrow'
                  ? Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) > 0.008
                  : false;
        if (valid) annotations.value.push(draft);
        renderAnnotations();
    }
    function configureBrush() {
        if (!pad) return;
        pad.compositeOperation = erasing.value ? 'destination-out' : 'source-over';
        pad.minWidth = pad.maxWidth = brush.value / 2;
        pad.dotSize = brush.value / 2;
    }
    watch([brush, erasing], configureBrush);
    function brushKey(event: KeyboardEvent) {
        const surface = canvas.value;
        if (
            !initialized.value ||
            mode.value === 'expand' ||
            !surface ||
            !pad ||
            event.isComposing ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey
        )
            return;
        const width = surface.clientWidth || 1;
        const height = surface.clientHeight || 1;
        const step = event.shiftKey ? brush.value : 1;
        switch (event.key) {
            case 'ArrowLeft':
                cursor.x = Math.max(0, cursor.x - step / width);
                break;
            case 'ArrowRight':
                cursor.x = Math.min(1, cursor.x + step / width);
                break;
            case 'ArrowUp':
                cursor.y = Math.max(0, cursor.y - step / height);
                break;
            case 'ArrowDown':
                cursor.y = Math.min(1, cursor.y + step / height);
                break;
            case ' ':
            case 'Enter':
                if (!event.repeat) {
                    const {
                        dotSize,
                        minWidth,
                        maxWidth,
                        penColor,
                        velocityFilterWeight,
                        compositeOperation,
                    } = pad;
                    pad.fromData(
                        [
                            {
                                dotSize,
                                minWidth,
                                maxWidth,
                                penColor,
                                velocityFilterWeight,
                                compositeOperation,
                                points: [
                                    {
                                        x: cursor.x * width,
                                        y: cursor.y * height,
                                        pressure: 0.5,
                                        time: event.timeStamp,
                                    },
                                ],
                            },
                        ],
                        { clear: false }
                    );
                    updateSelection();
                }
                break;
            default:
                return;
        }
        event.preventDefault();
        event.stopPropagation();
    }
    function updateSelection() {
        strokes.value = pad?.toData().length ?? 0;
        const surface = canvas.value;
        const pixels = surface
            ?.getContext('2d')
            ?.getImageData(0, 0, surface.width, surface.height).data;
        painted.value = Boolean(pixels?.some((value, index) => index % 4 === 3 && value > 0));
    }
    async function ready() {
        const image = original.value;
        if (!image) return;
        try {
            expandedImageBounds(image.naturalWidth, image.naturalHeight, margins);
        } catch {
            error.value = t('imageEdit.tooLarge');
            return;
        }
        dimensions.value = { width: image.naturalWidth, height: image.naturalHeight };
        await nextTick();
        if (!canvas.value) return;
        observer?.disconnect();
        observer = new ResizeObserver(resize);
        observer.observe(canvas.value);
        pad = new SignaturePad(canvas.value, { penColor: getComputedStyle(canvas.value).color });
        configureBrush();
        resize();
        if (props.initialStrokes?.length && canvas.value) {
            const width = canvas.value.clientWidth;
            const height = canvas.value.clientHeight;
            const base = Math.min(width, height);
            if (width > 0 && height > 0) {
                const penColor = getComputedStyle(canvas.value).color;
                pad.fromData(
                    props.initialStrokes.map((stroke) => {
                        const radius = Math.max(0.5, (stroke.size * base) / 2);
                        return {
                            dotSize: radius,
                            minWidth: radius,
                            maxWidth: radius,
                            penColor,
                            velocityFilterWeight: pad!.velocityFilterWeight,
                            compositeOperation: stroke.erase ? 'destination-out' : 'source-over',
                            points: stroke.points.map((point, index) => ({
                                x: point.x * width,
                                y: point.y * height,
                                pressure: 0.5,
                                time: index,
                            })),
                        };
                    })
                );
                updateSelection();
            }
        }
        pad.addEventListener('endStroke', updateSelection);
        initialized.value = true;
        emit('ready');
        canvas.value.focus({ preventScroll: true });
    }
    function exportNormalizedStrokes(): RegionStroke[] | undefined {
        const surface = canvas.value;
        if (!pad || !surface || mode.value === 'expand') return undefined;
        const width = surface.clientWidth;
        const height = surface.clientHeight;
        const base = Math.min(width, height);
        if (!width || !height || !base) return undefined;
        const groups = pad.toData();
        if (!groups.length) return undefined;
        return groups
            .filter((group) => group.points.length > 0)
            .map((group) => ({
                size: (group.maxWidth * 2) / base,
                ...(group.compositeOperation === 'destination-out' ? { erase: true } : {}),
                points: group.points.map((point) => ({
                    x: Math.min(1, Math.max(0, point.x / width)),
                    y: Math.min(1, Math.max(0, point.y / height)),
                })),
            }));
    }
    function undo() {
        if (mode.value === 'annotate') {
            if (pendingText.value) {
                pendingText.value = null;
                return;
            }
            annotations.value.pop();
            renderAnnotations();
            return;
        }
        if (pad && mode.value !== 'expand') {
            pad.fromData(pad.toData().slice(0, -1));
            updateSelection();
        }
    }
    function toggleEdge(edge: keyof ImageMargins) {
        const dimension =
            edge === 'left' || edge === 'right' ? dimensions.value.width : dimensions.value.height;
        const value = margins[edge] ? 0 : Math.max(1, Math.round(dimension / 4));
        try {
            expandedImageBounds(dimensions.value.width, dimensions.value.height, {
                ...margins,
                [edge]: value,
            });
            margins[edge] = value;
            error.value = '';
        } catch {
            error.value = t('imageEdit.tooLarge');
        }
    }
    function chooseMode(selected: RegionEditMode) {
        if (!modes.includes(selected)) return;
        commitPendingText();
        if (selected !== 'expand') for (const edge of edges) margins[edge] = 0;
        mode.value = selected;
        void nextTick(renderAnnotations);
    }
    function setAnnotationTool(tool: AnnotationTool) {
        commitPendingText();
        annotationTool.value = tool;
        if (tool === 'text' && !userPickedTextColor) {
            annotationColor.value = '#18181b';
        }
    }
    function setAnnotationColor(color: string) {
        if (annotationTool.value === 'text') userPickedTextColor = true;
        annotationColor.value = color;
    }
    function setErasing(value: boolean) {
        erasing.value = value;
    }
    function setBrush(value: number) {
        brush.value = value;
    }
    async function apply() {
        commitPendingText();
        if (!canApply.value || !original.value || !canvas.value) return;
        exporting.value = true;
        try {
            if (mode.value === 'annotate') {
                const img = original.value;
                const width = img.naturalWidth;
                const height = img.naturalHeight;
                const offscreen = document.createElement('canvas');
                offscreen.width = width;
                offscreen.height = height;
                const ctx = offscreen.getContext('2d');
                if (!ctx) throw new Error('Canvas 2D unavailable');
                ctx.drawImage(img, 0, 0, width, height);
                for (const item of annotations.value) drawAnnotation(ctx, item, width, height);
                const blob = await new Promise<Blob | null>((resolve) =>
                    offscreen.toBlob(resolve, 'image/png')
                );
                if (!blob) throw new Error('Failed to export annotated image');
                const base = new Uint8Array(await blob.arrayBuffer());
                emit('apply', { base }, '');
                return;
            }
            const instruction = mode.value === 'replace' ? '' : t(`imageEdit.${mode.value}Prompt`);
            const result = await createRegionEdit(original.value, canvas.value, margins);
            const strokes = exportNormalizedStrokes();
            emit('apply', { ...result, ...(strokes?.length ? { strokes } : {}) }, instruction);
        } catch {
            error.value = t('imageEdit.exportFailed');
        } finally {
            exporting.value = false;
        }
    }

    function onBackdropPointerDown(event: PointerEvent) {
        backdropPointerDown = event.target === root.value || event.target === stageWrap.value;
    }

    function onBackdropClick(event: MouseEvent) {
        const isBackdrop = event.target === root.value || event.target === stageWrap.value;
        const shouldClose = backdropPointerDown && isBackdrop;
        backdropPointerDown = false;
        if (shouldClose) emit('closePreview');
    }

    defineExpose({
        mode,
        annotationTool,
        annotationColor,
        erasing,
        brush,
        strokes,
        canUndo,
        margins,
        bounds,
        initialized,
        canApply,
        chooseMode,
        setAnnotationTool,
        setAnnotationColor,
        setErasing,
        setBrush,
        toggleEdge,
        undo,
        apply,
    });
</script>

<template>
    <div
        ref="root"
        tabindex="-1"
        data-image-preview-region
        class="absolute inset-0 z-10 flex flex-col items-center justify-center p-12 text-primary outline-none"
        @pointerdown="onBackdropPointerDown"
        @click="onBackdropClick"
        @keydown.esc.stop.prevent="emit('close')"
        @wheel.stop
        @contextmenu.stop
    >
        <div ref="stageWrap" class="relative min-h-0 w-full min-w-0 flex-1 overflow-hidden">
            <div
                data-region-stage
                class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden"
                :class="[mode === 'expand' ? 'bg-border' : '', initialized ? '' : 'opacity-0']"
                :style="stageStyle"
            >
                <div class="absolute" :style="originStyle">
                    <img
                        ref="original"
                        :src="src"
                        crossorigin="anonymous"
                        :alt="name"
                        draggable="false"
                        class="block size-full object-contain"
                        @load="ready"
                        @error="error = t('imageGeneration.unavailable')"
                    />
                    <canvas
                        ref="canvas"
                        role="button"
                        :aria-disabled="!initialized"
                        :tabindex="initialized && mode !== 'expand' && mode !== 'annotate' ? 0 : -1"
                        class="peer absolute inset-0 size-full touch-none text-primary opacity-60"
                        :class="{
                            invisible: mode === 'expand' || mode === 'annotate',
                            'pointer-events-none': mode === 'annotate',
                        }"
                        :aria-label="t('imageEdit.selection')"
                        :aria-describedby="brushKeysId"
                        @keydown="brushKey"
                    />
                    <canvas
                        ref="annotationCanvas"
                        class="absolute inset-0 size-full touch-none"
                        :class="
                            mode === 'annotate'
                                ? annotationTool === 'text'
                                    ? 'cursor-text'
                                    : 'cursor-crosshair'
                                : 'pointer-events-none invisible'
                        "
                        @pointerdown="onAnnotationPointerDown"
                        @pointermove="onAnnotationPointerMove"
                        @pointerup="onAnnotationPointerUp"
                        @pointercancel="onAnnotationPointerUp"
                    />
                    <div
                        v-if="pendingText && mode === 'annotate'"
                        data-annotation-text-editor
                        :data-dark-text="annotationColor === '#18181b' || undefined"
                        class="absolute z-10 inline-grid max-w-4/5 items-center border border-text-primary/50 px-1 py-0.5 font-sans leading-none font-semibold"
                        :style="{
                            left: `${Math.min(82, pendingText.x * 100)}%`,
                            top: `${Math.min(88, pendingText.y * 100)}%`,
                            fontSize: `${annotationFontSize}px`,
                            color: annotationColor,
                        }"
                        @pointerdown.stop
                        @mousedown.stop
                        @click.stop
                    >
                        <span
                            aria-hidden="true"
                            class="invisible col-start-1 row-start-1 px-0.5 whitespace-pre"
                        >
                            {{ pendingText.value || t('imageEdit.textPlaceholder') }}
                        </span>
                        <input
                            ref="textInput"
                            v-model="pendingText.value"
                            type="text"
                            size="1"
                            :placeholder="t('imageEdit.textPlaceholder')"
                            data-annotation-text-input
                            class="col-start-1 row-start-1 w-full min-w-0 bg-transparent px-0.5 text-inherit outline-none placeholder:text-current placeholder:opacity-50"
                            @keydown.enter.stop.prevent="commitPendingText"
                            @keydown.esc.stop.prevent="pendingText = null"
                            @keydown.stop
                            @blur="commitPendingText"
                        />
                    </div>
                    <span
                        aria-hidden="true"
                        class="pointer-events-none absolute hidden -translate-x-1/2 -translate-y-1/2 rounded-full border border-background ring-1 ring-foreground peer-focus-visible:block"
                        :style="{
                            left: `${cursor.x * 100}%`,
                            top: `${cursor.y * 100}%`,
                            width: `${brush}px`,
                            height: `${brush}px`,
                        }"
                    />
                </div>
            </div>
        </div>
        <span :id="brushKeysId" class="sr-only">{{ t('imageEdit.brushKeys') }}</span>
        <p v-if="error" role="alert" class="text-sm text-text-danger">{{ error }}</p>
    </div>
</template>

<style scoped>
    [data-annotation-text-editor] {
        text-shadow: 0 1px 3px rgb(0 0 0 / 0.55);
    }

    [data-annotation-text-editor][data-dark-text] {
        text-shadow: 0 1px 2px rgb(255 255 255 / 0.7);
    }

    [data-annotation-text-input] {
        text-shadow: inherit;
    }

    [data-annotation-text-input]::selection {
        background: rgb(59 130 246 / 0.28);
    }
</style>
