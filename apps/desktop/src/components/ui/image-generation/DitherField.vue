<script setup lang="ts">
    import { onMounted, onScopeDispose, ref, watchEffect } from 'vue';

    import { useMotion } from '@/composables/useMotion';

    import type { ImageEffectProfile } from './effects';

    const props = defineProps<{
        interactive: boolean;
        paused?: boolean;
        profile: ImageEffectProfile;
    }>();
    const canvas = ref<HTMLCanvasElement | null>(null);
    const { reducedMotion, windowVisible } = useMotion();
    const visible = ref(true);
    const documentVisible = ref(!document.hidden);
    const hover = window.matchMedia?.('(hover: hover) and (pointer: fine)');
    const canHover = ref(hover?.matches ?? false);
    const updateHover = () => (canHover.value = hover?.matches ?? false);
    const updateVisibility = () => (documentVisible.value = !document.hidden);
    hover?.addEventListener('change', updateHover);
    document.addEventListener('visibilitychange', updateVisibility);
    let intersection: IntersectionObserver | undefined;

    const retainedTime = { value: 0 };

    onMounted(() => {
        if (typeof IntersectionObserver === 'undefined' || !canvas.value) return;
        intersection = new IntersectionObserver(([entry]) => {
            visible.value = entry?.isIntersecting ?? false;
        });
        intersection.observe(canvas.value);
    });

    onScopeDispose(() => {
        intersection?.disconnect();
        hover?.removeEventListener('change', updateHover);
        document.removeEventListener('visibilitychange', updateVisibility);
    });

    const clamp = (value: number, minimum = 0, maximum = 1) =>
        Math.max(minimum, Math.min(maximum, value));
    const smoothstep = (minimum: number, maximum: number, value: number) => {
        const ratio = clamp((value - minimum) / (maximum - minimum));
        return ratio * ratio * (3 - 2 * ratio);
    };
    const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;
    const mod = (value: number, divisor: number) => ((value % divisor) + divisor) % divisor;

    function hash(column: number, row: number, seed: number) {
        let value = Math.imul(column | 0, 0x1f123bb5) ^ Math.imul(row | 0, 0x5f356495) ^ seed;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    }

    function noise(x: number, y: number, seed: number) {
        const column = Math.floor(x);
        const row = Math.floor(y);
        const localX = smoothstep(0, 1, x - column);
        const localY = smoothstep(0, 1, y - row);
        return mix(
            mix(hash(column, row, seed), hash(column + 1, row, seed), localX),
            mix(hash(column, row + 1, seed), hash(column + 1, row + 1, seed), localX),
            localY
        );
    }

    function fbm(x: number, y: number, time: number, seed: number) {
        let total = 0;
        let amplitude = 0.5;
        let weight = 0;
        for (let octave = 0; octave < 4; octave++) {
            total +=
                noise(x + time * 0.2 * (octave + 1), y - time * 0.12, seed + octave * 1013) *
                amplitude;
            weight += amplitude;
            x *= 2;
            y *= 2;
            amplitude *= 0.5;
        }
        return total / weight;
    }

    function segmentDistance(
        x: number,
        y: number,
        startX: number,
        startY: number,
        endX: number,
        endY: number
    ) {
        const deltaX = endX - startX;
        const deltaY = endY - startY;
        const length = deltaX * deltaX + deltaY * deltaY;
        const ratio = length ? clamp(((x - startX) * deltaX + (y - startY) * deltaY) / length) : 0;
        return Math.hypot(x - (startX + deltaX * ratio), y - (startY + deltaY * ratio));
    }

    function snowflakeDistance(
        x: number,
        y: number,
        centerX: number,
        centerY: number,
        armLength: number,
        rotation: number
    ) {
        const deltaX = x - centerX;
        const deltaY = y - centerY;
        const radius = Math.hypot(deltaX, deltaY);
        const sector = Math.PI / 6;
        const angle = Math.atan2(deltaY, deltaX) - rotation;
        const folded = Math.abs(mod(angle + sector / 2, sector) - sector / 2);
        const foldedX = radius * Math.cos(folded);
        const foldedY = radius * Math.sin(folded);
        const branchX = armLength * 0.52;
        const branchAngle = 0.82;
        return Math.min(
            segmentDistance(foldedX, foldedY, 0, 0, armLength, 0),
            segmentDistance(
                foldedX,
                foldedY,
                branchX,
                0,
                branchX + Math.cos(branchAngle) * armLength * 0.28,
                Math.sin(branchAngle) * armLength * 0.28
            )
        );
    }

    function patternValue(
        x: number,
        y: number,
        column: number,
        row: number,
        width: number,
        height: number,
        time: number,
        profile: ImageEffectProfile
    ) {
        const seed = profile.seed;
        const scale = profile.noiseScale;
        const qx = (x - width / 2) / scale;
        const qy = (y - height / 2) / scale;
        const n = fbm(qx, qy, time * 0.32, seed);
        const radius = Math.hypot(qx, qy);

        switch (profile.pattern) {
            case 'ripple': {
                const wave = 0.5 + 0.5 * Math.sin((radius * 5.2 * Math.PI) / 2 - 2.6 * time);
                return smoothstep(0.15, 0.85, mix(n, wave, 0.6) * (0.55 + 0.6 * n));
            }
            case 'fbm-breath': {
                const breath = 0.82 + 0.18 * Math.sin(time * 1.7 + n * 4.5);
                return clamp(smoothstep(0.28, 0.74, n) * breath);
            }
            case 'double-helix': {
                const unit = height / 306;
                const phase = x / 44 - 1.8 * time;
                const upper = 72 * unit * Math.sin(phase);
                const lower = -upper;
                const upperY = height / 2 + upper;
                const lowerY = height / 2 + lower;
                const distance = Math.min(Math.abs(y - upperY), Math.abs(y - lowerY));
                const strand = Math.exp(
                    -0.5 * (distance / Math.max(10 * unit, profile.pitch * 0.8)) ** 2
                );
                const betweenStrands =
                    y >= Math.min(upperY, lowerY) && y <= Math.max(upperY, lowerY);
                const basePair = column % 2 === 0 && betweenStrands ? 0.72 : 0;
                return clamp(Math.max(strand * (0.72 + Math.cos(phase) * 0.2), basePair * 0.72));
            }
            case 'static-grain': {
                const phase = time * 2.5;
                const step = Math.floor(phase);
                const current = hash(column, row, seed + step * 83);
                const next = hash(column, row, seed + (step + 1) * 83);
                const grain = mix(current, next, smoothstep(0, 1, phase - step));
                return mix(n, grain, 0.42);
            }
            case 'spiral-arms': {
                const angle = Math.atan2(qy, qx);
                const arm = 0.5 + 0.5 * Math.sin(3 * angle + 5.5 * radius - 2.2 * time);
                return smoothstep(0.12, 0.85, mix(n, arm, 0.55) * (0.6 + 0.5 * n));
            }
            case 'domain-warp': {
                const driftX = 0.22 * time;
                const driftY = -0.1 * time;
                const warpX = fbm(qx * 1.1 + driftX, qy * 1.1 + driftY, time * 0.32, seed + 17);
                const warpY = fbm(
                    qx * 1.1 + driftX + 5.2,
                    qy * 1.1 + driftY,
                    time * 0.32,
                    seed + 31
                );
                return smoothstep(
                    0.34,
                    0.7,
                    fbm(
                        qx + 4 * (warpX - 0.5) + 1.6 * driftX,
                        qy + 4 * (warpY - 0.5) + 1.6 * driftY,
                        time * 0.32,
                        seed + 43
                    )
                );
            }
            case 'sine-plasma': {
                const sum =
                    Math.sin(2.6 * qx + 0.9 * time) +
                    Math.sin(3.1 * qy - 1.1 * time) +
                    Math.sin(2.2 * (qx + qy) + 0.7 * time) +
                    Math.sin(4.4 * radius - 1.5 * time);
                return smoothstep(0.2, 0.8, mix(0.5 + 0.125 * sum, n, 0.35));
            }
            case 'light-band': {
                const progress = mod(time / 3.3, 1);
                const band = 1 - smoothstep(0.08, 0.24, Math.abs((qx + qy + 1.5) / 3 - progress));
                return smoothstep(0.12, 0.82, n * 0.42 + band * 0.58);
            }
            case 'snowflakes': {
                let flake = 0;
                const box = Math.max(0.27 * height, 11 * profile.pitch);
                const armLength = Math.max(0.37 * box, profile.pitch * 4);
                for (let index = 0; index < 5; index++) {
                    const centerX =
                        hash(index, 1, seed + 211) * width + Math.sin(time * 0.3 + index) * 12;
                    const centerY =
                        mod(hash(index, 2, seed + 223) * (height + box) + time * 18, height + box) -
                        box / 2;
                    const distance = snowflakeDistance(
                        x,
                        y,
                        centerX,
                        centerY,
                        armLength,
                        time * 0.08 + hash(index, 3, seed + 227) * Math.PI
                    );
                    flake = Math.max(
                        flake,
                        1 - smoothstep(profile.pitch * 0.12, profile.pitch * 0.32, distance)
                    );
                }
                const snowX = hash(column, row, seed + 307) * width;
                const snowY = mod(hash(column, row, seed + 311) * height + time * 42, height);
                const snowDistance = Math.hypot(x - snowX, y - snowY);
                const dust = (1 - smoothstep(0, profile.pitch * 0.2, snowDistance)) * 0.48;
                return clamp(Math.max(n * 0.16, flake, dust));
            }
        }
    }

    watchEffect((cleanup) => {
        const element = canvas.value;
        if (!element || !windowVisible.value || !documentVisible.value || !visible.value) return;
        const context = element.getContext('2d');
        if (!context) return;
        const reduce = reducedMotion.value;
        const interactive = props.interactive && canHover.value && !reduce;
        const paused = props.paused ?? false;
        const profile = props.profile;
        const initialTime = retainedTime.value;
        const frameStart = performance.now();
        let frame = 0;
        let width = 0;
        let height = 0;
        let color = '';
        const pointer = { x: 0, y: 0, targetX: 0, targetY: 0, inside: false };

        const draw = (elapsed: number) => {
            retainedTime.value = elapsed;
            const time = reduce ? 0 : (elapsed / 1000) * profile.breathing;
            const fadeIn = reduce ? 1 : smoothstep(0, 500, elapsed);
            context.clearRect(0, 0, width, height);
            const pitch = profile.pitch;
            const columns = Math.max(1, Math.floor(width / pitch));
            const rows = Math.max(1, Math.floor(height / pitch));
            const offsetX = (width - (columns - 1) * pitch) / 2;
            const offsetY = (height - (rows - 1) * pitch) / 2;
            const pointerRadius = Math.min(width, height) * 0.38;
            context.fillStyle = color;

            for (let row = 0; row < rows; row++) {
                for (let column = 0; column < columns; column++) {
                    const anchorX = offsetX + column * pitch;
                    const anchorY = offsetY + row * pitch;
                    let value = patternValue(
                        anchorX,
                        anchorY,
                        column,
                        row,
                        width,
                        height,
                        time,
                        profile
                    );
                    value = clamp(0.5 + (value - 0.5) * 1.7);
                    const distanceFromCenter = Math.hypot(
                        anchorX - width / 2,
                        anchorY - height / 2
                    );
                    const wave = Math.sin(time * 2.1 - distanceFromCenter * 0.03);
                    const pulse = 0.5 + 0.5 * wave;
                    value = Math.max(value, 0.05 + 0.05 * pulse);
                    if (interactive && pointer.inside && pointerRadius > 0) {
                        const distance = Math.hypot(anchorX - pointer.x, anchorY - pointer.y);
                        const proximity = Math.max(0, 1 - distance / pointerRadius);
                        value = Math.max(value, proximity * proximity * (3 - 2 * proximity) * 0.65);
                    }
                    const edgeDistance = Math.min(
                        anchorX,
                        anchorY,
                        width - anchorX,
                        height - anchorY
                    );
                    const vignette = 0.65 + 0.35 * smoothstep(8, 72, edgeDistance);
                    const breath = 0.9 + 0.1 * wave;
                    const dotRadius = mix(0.85, pitch * profile.dotSize, value) * breath;
                    context.globalAlpha = fadeIn * (0.12 + 0.88 * value) * vignette;
                    context.beginPath();
                    context.arc(anchorX, anchorY, dotRadius, 0, Math.PI * 2);
                    context.fill();
                }
            }
            context.globalAlpha = 1;
        };

        const animate = (time: number) => {
            draw(initialTime + time - frameStart);
            if (!paused) frame = requestAnimationFrame(animate);
        };

        const resize = () => {
            const rect = element.getBoundingClientRect();
            width = rect.width;
            height = rect.height;
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            element.width = Math.round(width * dpr);
            element.height = Math.round(height * dpr);
            context.setTransform(dpr, 0, 0, dpr, 0, 0);
            color = getComputedStyle(element).color;
            pointer.x = pointer.targetX = width / 2;
            pointer.y = pointer.targetY = height / 2;
            draw(initialTime);
        };

        const move = (event: PointerEvent) => {
            const rect = element.getBoundingClientRect();
            pointer.inside = true;
            pointer.targetX = event.clientX - rect.left;
            pointer.targetY = event.clientY - rect.top;
        };
        const leave = () => (pointer.inside = false);
        const observer = new ResizeObserver(resize);
        observer.observe(element);
        resize();
        if (!reduce && !paused) frame = requestAnimationFrame(animate);
        if (interactive) {
            element.addEventListener('pointermove', move, { passive: true });
            element.addEventListener('pointerleave', leave);
        }
        cleanup(() => {
            cancelAnimationFrame(frame);
            observer.disconnect();
            element.removeEventListener('pointermove', move);
            element.removeEventListener('pointerleave', leave);
        });
    });
</script>

<template>
    <canvas
        ref="canvas"
        data-dither-field
        aria-hidden="true"
        class="absolute inset-0 size-full text-foreground"
    />
</template>
