import { describe, expect, it } from 'vitest';

import {
    DEFAULT_IMAGE_SIZES,
    IMAGE_SIZE_PRESETS,
    imageControls,
    isCustomImageSize,
    isImageSizeAllowed,
} from '../src/catalog/imageControls';
import { openAIImageCapabilities } from '../src/providers/openai';

describe('given mainstream image products expose preset aspect ratios', () => {
    it('user sees thirteen ratios where every preset is a legal custom image size', () => {
        expect(IMAGE_SIZE_PRESETS.map(({ label }) => label)).toEqual([
            '1:1',
            '4:3',
            '3:4',
            '5:4',
            '4:5',
            '3:2',
            '2:3',
            '16:9',
            '9:16',
            '2:1',
            '1:2',
            '21:9',
            '9:21',
        ]);
        for (const preset of IMAGE_SIZE_PRESETS) {
            expect(isCustomImageSize(preset.size)).toBe(true);
        }
    });

    it.each(['1024x1024', '1536x864', '2016x864', '3840x2160'])(
        'user submits the legal custom size %s',
        (size) => {
            expect(isCustomImageSize(size)).toBe(true);
        }
    );

    it.each([
        ['an edge that is not a multiple of 16', '1032x1024'],
        ['a ratio beyond three to one', '2560x768'],
        ['an area below the minimum', '512x512'],
        ['an edge above the maximum', '4096x2048'],
        ['a malformed value', '1024 by 1024'],
    ])('user is rejected for %s', (_case, size) => {
        expect(isCustomImageSize(size)).toBe(false);
    });
});

describe('given a model reports its image size support', () => {
    it('user accepts any legal custom size only when the model declares custom sizes', () => {
        expect(
            isImageSizeAllowed('2016x864', {
                customSizes: true,
            })
        ).toBe(true);
        expect(
            isImageSizeAllowed('1000x1000', {
                customSizes: true,
            })
        ).toBe(false);
    });

    it('user sees only the declared fixed sizes instead of the wider preset list', () => {
        const controls = { sizes: ['1024x1024', '1536x1024'] };
        expect(isImageSizeAllowed('1536x1024', controls)).toBe(true);
        expect(isImageSizeAllowed('1024x768', controls)).toBe(false);
    });

    it('user falls back to the three standard sizes when fixed sizes are not declared', () => {
        expect(isImageSizeAllowed('1024x1536', {})).toBe(true);
        expect(isImageSizeAllowed('1024x768', {})).toBe(false);
        expect(DEFAULT_IMAGE_SIZES).toEqual(['1024x1024', '1536x1024', '1024x1536']);
    });
});

describe('given image controls are derived from the provider catalog', () => {
    it('user receives the upstream ten-image limit and custom size support for a current GPT image model', () => {
        expect(
            imageControls(
                'gpt-image-2.6-sunburst',
                { imageModes: ['generate', 'edit'] },
                {
                    fileInput: true,
                    maskInput: true,
                    maxImagesPerCall: 10,
                    customSizes: true,
                }
            )
        ).toMatchObject({
            edit: true,
            mask: true,
            size: true,
            quality: true,
            sizes: undefined,
            customSizes: true,
            maxCount: 10,
        });
    });

    it('user receives the fixed size list when the model only supports standard dimensions', () => {
        expect(
            imageControls('gpt-image-1', undefined, {
                fileInput: true,
                maskInput: true,
                maxImagesPerCall: 1,
                sizes: ['1024x1024', '1536x1024', '1024x1536'],
            })
        ).toMatchObject({
            sizes: ['1024x1024', '1536x1024', '1024x1536'],
            customSizes: false,
            maxCount: 1,
        });
    });

    it('user keeps a gateway batch declaration when it is lower than the upstream ceiling', () => {
        expect(
            imageControls(
                'gateway-image',
                { imageModes: ['generate'], maxBatchSize: 3 },
                {
                    fileInput: false,
                    maskInput: false,
                    maxImagesPerCall: 10,
                }
            )
        ).toMatchObject({ maxCount: 3 });
    });

    it('user never receives more than ten images even when a declaration asks for more', () => {
        expect(
            imageControls('gateway-image', { imageModes: ['generate'], maxBatchSize: 20 })
        ).toMatchObject({ maxCount: 10 });
    });

    it('user keeps a conservative four-image limit for a declared image endpoint without catalog data', () => {
        expect(imageControls('gateway-image', { imageModes: ['generate'] })).toMatchObject({
            maxCount: 4,
        });
    });

    it('user receives a single image when neither a declaration nor a catalog entry exists', () => {
        expect(imageControls('unknown-image', undefined)).toMatchObject({ maxCount: 1 });
    });
});

describe('given the OpenAI catalog declares image capabilities', () => {
    it('user receives custom sizes and ten images from a current GPT image model', () => {
        expect(openAIImageCapabilities('gpt-image-2.6-sunburst')).toEqual({
            fileInput: true,
            maskInput: true,
            maxImagesPerCall: 10,
            sizes: undefined,
            customSizes: true,
        });
    });

    it('user receives the three fixed sizes from a model without custom dimensions', () => {
        expect(openAIImageCapabilities('gpt-image-1')).toEqual({
            fileInput: true,
            maskInput: true,
            maxImagesPerCall: 10,
            sizes: ['1024x1024', '1536x1024', '1024x1536'],
            customSizes: false,
        });
    });
});
