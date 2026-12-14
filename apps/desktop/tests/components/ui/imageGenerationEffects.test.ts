import { describe, expect, it } from 'vitest';

import {
    createImageEffectProfile,
    imageLoadingPatterns,
    imagePatternDefaults,
    imageRevealEffects,
} from '@/components/ui/image-generation/effects';
import {
    createRevealField,
    writeRevealFrame,
    writeRevealMask,
} from '@/components/ui/image-generation/renderer';

describe('given generated images use randomized animation profiles', () => {
    it('user sees all loading patterns and reveals with bounded parameters for each image', () => {
        const profiles = Array.from({ length: 512 }, (_, index) =>
            createImageEffectProfile(index + 1)
        );

        expect(new Set(profiles.map(({ pattern }) => pattern))).toEqual(
            new Set(imageLoadingPatterns)
        );
        expect(new Set(profiles.map(({ reveal }) => reveal))).toEqual(new Set(imageRevealEffects));
        for (const profile of profiles) {
            expect(profile.pitch).toBeGreaterThanOrEqual(12);
            expect(profile.pitch).toBeLessThanOrEqual(36);
            expect(profile.dotSize).toBeGreaterThanOrEqual(0.05);
            expect(profile.dotSize).toBeLessThanOrEqual(0.3);
            expect(profile.noiseScale).toBeGreaterThanOrEqual(80);
            expect(profile.noiseScale).toBeLessThanOrEqual(360);
            expect(profile.breathing).toBeGreaterThanOrEqual(0.4);
            expect(profile.breathing).toBeLessThanOrEqual(3);
            expect(profile.duration).toBeGreaterThanOrEqual(400);
            expect(profile.duration).toBeLessThanOrEqual(3000);
            expect(profile.zoom).toBeGreaterThanOrEqual(1);
            expect(profile.zoom).toBeLessThanOrEqual(1.3);
            expect(profile.blur).toBeGreaterThanOrEqual(0);
            expect(profile.blur).toBeLessThanOrEqual(6);
            expect(profile.bend).toBeGreaterThanOrEqual(0);
            expect(profile.bend).toBeLessThanOrEqual(20);
            expect(profile.dispersion).toBeGreaterThanOrEqual(0);
            expect(profile.dispersion).toBeLessThanOrEqual(1);
        }
    });

    it('user sees each loading pattern stay near its own animation defaults', () => {
        for (const pattern of imageLoadingPatterns) {
            const defaults = imagePatternDefaults[pattern];
            const profiles = Array.from({ length: 64 }, (_, index) =>
                createImageEffectProfile(index + 1, pattern)
            );

            for (const profile of profiles) {
                expect(profile.pattern).toBe(pattern);
                expect(profile.pitch).toBeGreaterThanOrEqual(defaults.pitch * 0.8);
                expect(profile.pitch).toBeLessThanOrEqual(defaults.pitch * 1.2);
                expect(profile.noiseScale).toBeGreaterThanOrEqual(defaults.noiseScale * 0.8);
                expect(profile.noiseScale).toBeLessThanOrEqual(defaults.noiseScale * 1.2);
                expect(profile.breathing).toBeGreaterThanOrEqual(defaults.breathing * 0.8);
                expect(profile.breathing).toBeLessThanOrEqual(defaults.breathing * 1.2);
                expect(profile.duration).toBeGreaterThanOrEqual(defaults.duration * 0.8);
                expect(profile.duration).toBeLessThanOrEqual(defaults.duration * 1.2);
                expect(profile.zoom).toBeGreaterThanOrEqual(defaults.zoom * 0.95);
                expect(profile.zoom).toBeLessThanOrEqual(defaults.zoom * 1.05);
                expect(profile.blur).toBeGreaterThanOrEqual(defaults.blur * 0.8);
                expect(profile.blur).toBeLessThanOrEqual(defaults.blur * 1.2);
                expect(profile.bend).toBeGreaterThanOrEqual(defaults.bend * 0.8);
                expect(profile.bend).toBeLessThanOrEqual(defaults.bend * 1.2);
                expect(profile.dispersion).toBeGreaterThanOrEqual(defaults.dispersion * 0.8);
                expect(profile.dispersion).toBeLessThanOrEqual(defaults.dispersion * 1.2);
            }
        }
    });

    it('user sees a consistent dot grid across every randomized loading style', () => {
        const profiles = Array.from({ length: 256 }, (_, index) =>
            createImageEffectProfile(index + 1)
        );

        for (const profile of profiles) {
            expect(profile.pitch).toBeGreaterThanOrEqual(15.1);
            expect(profile.pitch).toBeLessThanOrEqual(16.9);
            expect(profile.dotSize).toBeGreaterThanOrEqual(0.193);
            expect(profile.dotSize).toBeLessThanOrEqual(0.207);
        }
    });

    it('user sees loading patterns paired with reveals independently rather than as fixed matches', () => {
        const profiles = Array.from({ length: 512 }, (_, index) =>
            createImageEffectProfile(index + 1)
        );

        expect(
            profiles.some(
                ({ pattern, reveal }) =>
                    (pattern === 'fbm-breath' && reveal !== 'halftone') ||
                    (pattern !== 'fbm-breath' && reveal === 'halftone')
            )
        ).toBe(true);
    });
});

describe('given any of the nine image reveals', () => {
    it('user sees the image fully uncovered when the reveal finishes', () => {
        const profile = createImageEffectProfile(881);
        const field = createRevealField(120, 180, profile.seed);
        const output = new Uint8ClampedArray(field.x.length * 4);

        for (const reveal of imageRevealEffects) {
            writeRevealMask({ ...profile, reveal }, field, 1, 0.8, output);
            expect(
                Array.from(output)
                    .filter((_, index) => index % 4 === 3)
                    .every((alpha) => alpha === 255)
            ).toBe(true);
        }
    });

    it('user sees image colour and edges refract only when the reveal bends them', () => {
        const profile = {
            ...createImageEffectProfile(882),
            reveal: 'fisheye' as const,
            zoom: 1,
        };
        const field = createRevealField(120, 180, profile.seed, 1);
        const source = new Uint8ClampedArray(field.x.length * 4);
        for (let index = 0; index < field.x.length; index++) {
            const offset = index * 4;
            source[offset] = (field.x[index]! / field.width) * 255;
            source[offset + 1] = (field.y[index]! / field.height) * 255;
            source[offset + 2] =
                ((field.x[index]! + field.y[index]!) / (field.width + field.height)) * 255;
            source[offset + 3] = 255;
        }

        const render = (bend: number, dispersion: number) => {
            const mask = new Uint8ClampedArray(source.length);
            const output = new Uint8ClampedArray(source.length);
            writeRevealFrame(
                { ...profile, bend, dispersion },
                field,
                0.62,
                0.4,
                source,
                mask,
                output
            );
            return output;
        };

        expect(render(6, 0.3)).not.toEqual(render(0, 0));
    });
});
