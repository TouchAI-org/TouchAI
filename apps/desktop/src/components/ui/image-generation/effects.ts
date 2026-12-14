export const imageLoadingPatterns = [
    'ripple',
    'fbm-breath',
    'double-helix',
    'static-grain',
    'spiral-arms',
    'domain-warp',
    'sine-plasma',
    'light-band',
    'snowflakes',
] as const;

export const imageRevealEffects = [
    'fisheye',
    'halftone',
    'unzip',
    'denoise',
    'spiral',
    'dissolve',
    'interference',
    'stream',
    'cell-bloom',
] as const;

export type ImageLoadingPattern = (typeof imageLoadingPatterns)[number];
export type ImageRevealEffect = (typeof imageRevealEffects)[number];

export interface ImageEffectProfile {
    pattern: ImageLoadingPattern;
    reveal: ImageRevealEffect;
    seed: number;
    pitch: number;
    dotSize: number;
    noiseScale: number;
    breathing: number;
    duration: number;
    zoom: number;
    blur: number;
    bend: number;
    dispersion: number;
}

interface ImagePatternDefaults {
    pitch: number;
    dotSize: number;
    noiseScale: number;
    breathing: number;
    duration: number;
    zoom: number;
    blur: number;
    bend: number;
    dispersion: number;
}

export const imagePatternDefaults: Record<ImageLoadingPattern, ImagePatternDefaults> = {
    ripple: {
        pitch: 20,
        dotSize: 0.15,
        noiseScale: 180,
        breathing: 0.9,
        duration: 1600,
        zoom: 1.06,
        blur: 3,
        bend: 6,
        dispersion: 0.35,
    },
    'fbm-breath': {
        pitch: 20,
        dotSize: 0.15,
        noiseScale: 180,
        breathing: 1,
        duration: 1600,
        zoom: 1.08,
        blur: 1.8,
        bend: 8,
        dispersion: 0.3,
    },
    'double-helix': {
        pitch: 18,
        dotSize: 0.15,
        noiseScale: 180,
        breathing: 1.1,
        duration: 1400,
        zoom: 1.1,
        blur: 3,
        bend: 6,
        dispersion: 0.25,
    },
    'static-grain': {
        pitch: 16,
        dotSize: 0.13,
        noiseScale: 180,
        breathing: 1,
        duration: 1800,
        zoom: 1.12,
        blur: 1.8,
        bend: 8,
        dispersion: 0.25,
    },
    'spiral-arms': {
        pitch: 20,
        dotSize: 0.15,
        noiseScale: 180,
        breathing: 1.2,
        duration: 1500,
        zoom: 1.1,
        blur: 3,
        bend: 6,
        dispersion: 0.35,
    },
    'domain-warp': {
        pitch: 20,
        dotSize: 0.15,
        noiseScale: 220,
        breathing: 1.2,
        duration: 1600,
        zoom: 1.1,
        blur: 4.2,
        bend: 6,
        dispersion: 0.3,
    },
    'sine-plasma': {
        pitch: 20,
        dotSize: 0.15,
        noiseScale: 200,
        breathing: 1,
        duration: 1600,
        zoom: 1.1,
        blur: 3,
        bend: 6,
        dispersion: 0.3,
    },
    'light-band': {
        pitch: 20,
        dotSize: 0.15,
        noiseScale: 180,
        breathing: 1.1,
        duration: 1300,
        zoom: 1.08,
        blur: 3,
        bend: 8,
        dispersion: 0.3,
    },
    snowflakes: {
        pitch: 15,
        dotSize: 0.14,
        noiseScale: 180,
        breathing: 1,
        duration: 1800,
        zoom: 1.1,
        blur: 3,
        bend: 8,
        dispersion: 0.35,
    },
};

const unifiedGrid = {
    pitch: 15.5,
    dotSize: 0.22,
} as const;

function generator(seed: number) {
    let value = seed >>> 0;
    return () => {
        value += 0x6d2b79f5;
        let result = value;
        result = Math.imul(result ^ (result >>> 15), result | 1);
        result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
        return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
    };
}

export function createImageEffectProfile(
    seed: number,
    patternOverride?: ImageLoadingPattern
): ImageEffectProfile {
    const random = generator(seed);
    const pattern =
        patternOverride ??
        imageLoadingPatterns[Math.floor(random() * imageLoadingPatterns.length)]!;
    const defaults = imagePatternDefaults[pattern];
    const jitter = (spread: number) => (random() * 2 - 1) * spread;
    const bounded = (value: number, minimum: number, maximum: number) =>
        Math.max(minimum, Math.min(maximum, value));
    const blend = (baseline: number, patternValue: number) => baseline * 0.75 + patternValue * 0.25;

    return {
        pattern,
        reveal: imageRevealEffects[Math.floor(random() * imageRevealEffects.length)]!,
        seed: Math.floor(random() * 0x7fffffff),
        pitch: bounded(blend(unifiedGrid.pitch, defaults.pitch) + jitter(0.2), 12, 36),
        dotSize: bounded(blend(unifiedGrid.dotSize, defaults.dotSize) + jitter(0.002), 0.05, 0.3),
        noiseScale: bounded(defaults.noiseScale * (1 + jitter(0.03)), 80, 360),
        breathing: bounded(defaults.breathing + jitter(0.03), 0.4, 3),
        duration: bounded(defaults.duration + jitter(60), 400, 3000),
        zoom: bounded(defaults.zoom + jitter(0.005), 1, 1.3),
        blur: bounded(defaults.blur + jitter(0.2), 0, 6),
        bend: bounded(defaults.bend + jitter(0.4), 0, 20),
        dispersion: bounded(defaults.dispersion + jitter(0.02), 0, 1),
    };
}

export function randomImageEffectSeed() {
    return Math.floor(Math.random() * 0x7fffffff);
}
