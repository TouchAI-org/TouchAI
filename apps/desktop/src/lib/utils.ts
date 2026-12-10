// Copyright (c) 2026. 千诚. Licensed under GPL v3.

import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

import { CUSTOM_COLORS, CUSTOM_FONT_SIZES, CUSTOM_RADII } from './designTokens.generated';

/*
 * tailwind-merge only knows Tailwind's built-in scale. Custom `--text-*`,
 * `--radius-*`, and `--color-*` tokens are generated from
 * `apps/desktop/src/styles/tokens/{primitive,semantic}.css` via `pnpm design:sync`
 * so `cn()` resolves overrides without a hand-maintained duplicate list.
 */
const twMergeConfigured = extendTailwindMerge({
    extend: {
        classGroups: {
            'font-size': [{ text: [...CUSTOM_FONT_SIZES] }],
            rounded: [{ rounded: [...CUSTOM_RADII] }],
        },
        theme: {
            color: [...CUSTOM_COLORS],
        },
    },
});

export function cn(...inputs: ClassValue[]) {
    return twMergeConfigured(clsx(inputs));
}
