// Copyright (c) 2026. 千诚. Licensed under GPL v3.

import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

import {
    CUSTOM_COLORS,
    CUSTOM_FONT_SIZES,
    CUSTOM_RADII,
    CUSTOM_Z_INDICES,
} from './designTokens.generated';

/*
 * tailwind-merge only knows Tailwind's built-in scale. Custom `--text-*`,
 * `--radius-*`, `--z-*`, and `--color-*` tokens are generated from
 * `apps/desktop/src/styles/tokens/{primitive,semantic}.css` via `pnpm design:sync`
 * so `cn()` resolves overrides without a hand-maintained duplicate list.
 */
const twMergeConfigured = extendTailwindMerge({
    extend: {
        classGroups: {
            'font-size': [{ text: [...CUSTOM_FONT_SIZES] }],
            rounded: [
                { rounded: [...CUSTOM_RADII] },
                // Concentric radius utilities from styles/utilities/concentric.css. Named
                // rather than generated because they are formulas, not scale steps: a
                // caller passing `rounded-*` next to one of them must still win.
                't-radius-segment-inner',
                't-radius-logo-inner',
                't-radius-inherit',
            ],
            z: [{ z: [...CUSTOM_Z_INDICES] }],
        },
        theme: {
            color: [...CUSTOM_COLORS],
        },
    },
});

export function cn(...inputs: ClassValue[]) {
    return twMergeConfigured(clsx(inputs));
}
