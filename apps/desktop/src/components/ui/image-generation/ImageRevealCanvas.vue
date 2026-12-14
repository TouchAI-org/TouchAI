<script setup lang="ts">
    import { onMounted, onScopeDispose, ref, watchEffect } from 'vue';

    import { useMotion } from '@/composables/useMotion';

    import type { ImageEffectProfile } from './effects';
    import { createRevealField, writeRevealFrame } from './renderer';

    const props = defineProps<{ profile: ImageEffectProfile }>();
    const emit = defineEmits<{ settled: [] }>();
    const canvas = ref<HTMLCanvasElement | null>(null);
    const { windowVisible } = useMotion();
    const documentVisible = ref(!document.hidden);
    const inViewport = ref(true);
    let frame: number | null = null;
    let drawFrame: ((time: number) => void) | undefined;
    let observer: ResizeObserver | undefined;
    let intersection: IntersectionObserver | undefined;
    let resizeImage: (() => void) | undefined;
    let disposed = false;

    const canDraw = () => windowVisible.value && documentVisible.value && inViewport.value;
    const stopFrame = () => {
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
    };
    const scheduleFrame = () => {
        if (!disposed && canDraw() && frame === null && drawFrame)
            frame = requestAnimationFrame(drawFrame);
    };
    const updateDocumentVisibility = () => {
        documentVisible.value = !document.hidden;
    };

    watchEffect(() => {
        if (canDraw()) scheduleFrame();
        else stopFrame();
    });

    function coverImage(
        context: CanvasRenderingContext2D,
        image: HTMLImageElement,
        width: number,
        height: number
    ) {
        const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
        const drawnWidth = image.naturalWidth * scale;
        const drawnHeight = image.naturalHeight * scale;
        context.drawImage(
            image,
            (width - drawnWidth) / 2,
            (height - drawnHeight) / 2,
            drawnWidth,
            drawnHeight
        );
    }

    function cubicBezier(progress: number) {
        const coordinate = (time: number, first: number, second: number) =>
            3 * (1 - time) ** 2 * time * first + 3 * (1 - time) * time ** 2 * second + time ** 3;
        let low = 0;
        let high = 1;
        for (let iteration = 0; iteration < 12; iteration++) {
            const middle = (low + high) / 2;
            if (coordinate(middle, 0.16, 0.3) < progress) low = middle;
            else high = middle;
        }
        return coordinate((low + high) / 2, 1, 1);
    }

    onMounted(async () => {
        const surface = canvas.value;
        const root = surface?.closest<HTMLElement>('[data-image-generation-canvas]');
        const image = root?.querySelector<HTMLImageElement>('img');
        const context = surface?.getContext('2d');
        if (
            !surface ||
            !root ||
            !image ||
            !context ||
            !image.naturalWidth ||
            !image.naturalHeight
        ) {
            emit('settled');
            return;
        }

        try {
            await image.decode();
        } catch {
            emit('settled');
            return;
        }
        if (disposed || !surface.isConnected) return;

        const sourceCanvas = document.createElement('canvas');
        const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
        if (!sourceContext) {
            emit('settled');
            return;
        }

        let width = 0;
        let height = 0;
        let field = createRevealField(1, 1, props.profile.seed);
        let sourcePixels = new Uint8ClampedArray(4);
        let maskPixels = new Uint8ClampedArray(4);
        let outputPixels = new ImageData(1, 1);
        let startedAt = 0;

        const resize = () => {
            const rect = surface.getBoundingClientRect();
            width = rect.width;
            height = rect.height;
            if (!width || !height) return;

            field = createRevealField(width, height, props.profile.seed, 2);
            sourceCanvas.width = field.sampleWidth;
            sourceCanvas.height = field.sampleHeight;
            sourceContext.imageSmoothingEnabled = true;
            sourceContext.imageSmoothingQuality = 'high';
            coverImage(sourceContext, image, field.sampleWidth, field.sampleHeight);
            try {
                sourcePixels = sourceContext.getImageData(
                    0,
                    0,
                    field.sampleWidth,
                    field.sampleHeight
                ).data;
            } catch {
                emit('settled');
                return;
            }
            maskPixels = new Uint8ClampedArray(sourcePixels.length);
            outputPixels = new ImageData(field.sampleWidth, field.sampleHeight);
            surface.width = field.sampleWidth;
            surface.height = field.sampleHeight;
            if (!startedAt) startedAt = performance.now();
            scheduleFrame();
        };
        resizeImage = resize;

        drawFrame = (time) => {
            frame = null;
            if (disposed || !canDraw() || !width || !height) return;

            const rawProgress = Math.min(
                1,
                Math.max(0, (time - startedAt) / props.profile.duration)
            );
            const progress = cubicBezier(rawProgress);
            writeRevealFrame(
                props.profile,
                field,
                progress,
                (time - startedAt) / 1000,
                sourcePixels,
                maskPixels,
                outputPixels.data
            );
            context.putImageData(outputPixels, 0, 0);

            const blur =
                props.profile.reveal === 'halftone'
                    ? props.profile.blur * (1 - Math.max(0, Math.min(1, (progress - 0.45) / 0.55)))
                    : props.profile.reveal === 'denoise'
                      ? props.profile.blur * (1 - progress) ** 1.4
                      : props.profile.blur * (1 - progress) ** 0.8;
            surface.style.filter = blur > 0.05 ? `blur(${blur}px)` : 'none';

            if (rawProgress >= 1) {
                emit('settled');
                return;
            }
            scheduleFrame();
        };

        if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(resize);
            observer.observe(surface);
        }
        if (typeof IntersectionObserver !== 'undefined') {
            intersection = new IntersectionObserver(([entry]) => {
                inViewport.value = entry?.isIntersecting ?? false;
            });
            intersection.observe(surface);
        }
        document.addEventListener('visibilitychange', updateDocumentVisibility);
        window.addEventListener('resize', resize);
        resize();
        scheduleFrame();
    });

    onScopeDispose(() => {
        disposed = true;
        stopFrame();
        observer?.disconnect();
        intersection?.disconnect();
        document.removeEventListener('visibilitychange', updateDocumentVisibility);
        if (resizeImage) window.removeEventListener('resize', resizeImage);
    });
</script>

<template>
    <canvas
        ref="canvas"
        data-image-reveal
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 size-full"
    />
</template>
