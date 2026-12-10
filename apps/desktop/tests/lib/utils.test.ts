// Copyright (c) 2026. 千诚. Licensed under GPL v3.

import { describe, expect, it } from 'vitest';

import {
    CUSTOM_COLORS,
    CUSTOM_FONT_SIZES,
    CUSTOM_RADII,
    CUSTOM_Z_INDICES,
} from '@/lib/designTokens.generated';
import { cn } from '@/lib/utils';

describe('user overrides primitive classes with TouchAI semantic tokens', () => {
    it('user given conflicting TouchAI semantic color tokens when merging via cn then sees the later token win', () => {
        expect(cn('bg-surface-sunken', 'bg-control')).toBe('bg-control');
        expect(cn('text-text-tertiary', 'text-text-heading')).toBe('text-text-heading');
        expect(cn('bg-canvas', 'bg-surface-floating')).toBe('bg-surface-floating');
    });

    it('user given conflicting custom radius, font-size, and z-index tokens when merging via cn then sees the later token win', () => {
        expect(cn('rounded-control', 'rounded-panel')).toBe('rounded-panel');
        expect(cn('text-compact', 'text-reading')).toBe('text-reading');
        expect(cn('z-modal', 'z-popover')).toBe('z-popover');
        expect(cn('z-50', 'z-lightbox')).toBe('z-lightbox');
    });

    it('user sees generated token tables include active semantic tokens from CSS', () => {
        expect(CUSTOM_COLORS).toContain('text-heading');
        expect(CUSTOM_COLORS).toContain('control');
        expect(CUSTOM_COLORS).toContain('surface-elevated');
        expect(CUSTOM_FONT_SIZES).toContain('compact');
        expect(CUSTOM_RADII).toContain('control');
        expect(CUSTOM_Z_INDICES).toContain('popover');
        expect(CUSTOM_Z_INDICES).toContain('lightbox');
    });
});
