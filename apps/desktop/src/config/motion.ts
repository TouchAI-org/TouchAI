// Copyright (c) 2026. 千诚. Licensed under GPL v3

export const ANIMATION_SPEEDS = { slower: 1.2, standard: 1, faster: 0.65 } as const;
export type AnimationSpeed = keyof typeof ANIMATION_SPEEDS;

/**
 * Locked 6-step Continuous Paper Craft duration ladder (DESIGN.md § 6.2).
 */
export const MOTION_DURATIONS = {
    micro: 100,
    quick: 150,
    fast: 200,
    medium: 260,
    slow: 360,
    morph: 640,
} as const;

/**
 * Locked Continuous Paper Craft easing curves (DESIGN.md § 6.2).
 * All scripted transitions consume these tuples rather than ad-hoc beziers.
 */
export type MotionBezier = [number, number, number, number];

export const MOTION_EASING: {
    readonly morph: MotionBezier;
    readonly enter: MotionBezier;
    readonly exit: MotionBezier;
    readonly inOut: MotionBezier;
    readonly linear: 'linear';
} = {
    morph: [0.4, 0, 0.2, 1],
    enter: [0.22, 1, 0.36, 1],
    exit: [0.4, 0, 1, 1],
    inOut: [0.42, 0, 0.58, 1],
    linear: 'linear',
};

export const MOTION_EASING_CSS = {
    morph: 'cubic-bezier(0.4, 0, 0.2, 1)',
    enter: 'cubic-bezier(0.22, 1, 0.36, 1)',
    exit: 'cubic-bezier(0.4, 0, 1, 1)',
    inOut: 'cubic-bezier(0.42, 0, 0.58, 1)',
    linear: 'linear',
} as const;

export function normalizeAnimationSpeed(value: unknown): AnimationSpeed {
    return value === 'slower' || value === 'standard' || value === 'faster' ? value : 'standard';
}

export function resolveMotionDuration(
    milliseconds: number,
    speed: AnimationSpeed,
    reduced: boolean
): number {
    return reduced ? 0 : milliseconds * ANIMATION_SPEEDS[speed];
}

/**
 * Continuous Paper Craft choreography distilled from SearchProviderCard.vue (DESIGN.md § 6.3).
 *
 * Every in-place surface morph shares this staged timeline scaled to 640ms base:
 *   1. Structural shell morphs continuously on `--ease-morph` (640ms)
 *   2. Departing view exits swiftly on `--ease-exit` (140ms)
 *   3. Secondary chrome (tabs / controls) and body fields arrive in gentle waves
 *   4. Back/return affordance settles quietly near completion
 *
 * High-frequency selectors (SegmentedControl / VisualChoiceGroup) share the
 * 360ms `indicator` track on `--ease-morph`.
 */
export function createMorphChoreography(duration: (milliseconds: number) => number) {
    const sec = (ms: number) => duration(ms) / 1000;
    return {
        surface: {
            type: 'tween' as const,
            duration: sec(MOTION_DURATIONS.morph),
            ease: MOTION_EASING.morph,
        },
        indicator: {
            type: 'tween' as const,
            duration: sec(MOTION_DURATIONS.slow),
            ease: MOTION_EASING.morph,
        },
        contentExit: {
            type: 'tween' as const,
            duration: sec(140),
            ease: MOTION_EASING.exit,
        },
        contentEnter: {
            type: 'tween' as const,
            duration: sec(240),
            delay: sec(120),
            ease: MOTION_EASING.morph,
        },
        tabsEnter: {
            type: 'tween' as const,
            duration: sec(MOTION_DURATIONS.fast),
            delay: sec(160),
            ease: MOTION_EASING.morph,
        },
        fieldsEnter: {
            type: 'tween' as const,
            duration: sec(MOTION_DURATIONS.medium),
            delay: sec(220),
            ease: MOTION_EASING.morph,
        },
        backEnter: {
            type: 'tween' as const,
            duration: sec(MOTION_DURATIONS.quick),
            delay: sec(500),
            ease: MOTION_EASING.enter,
        },
    };
}
