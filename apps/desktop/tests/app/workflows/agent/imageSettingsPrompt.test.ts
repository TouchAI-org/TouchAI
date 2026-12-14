import { describe, expect, it } from 'vitest';

import { imageSettingsPrompt, withoutImageSettingsPrompt } from '@/utils/imagePrompt';

describe('given image generation settings', () => {
    it('user sees the ratio, quality and count in the image prompt', () => {
        expect(
            imageSettingsPrompt({
                size: '1536x864',
                quality: 'high',
                count: 4,
            })
        ).toBe('比例16:9，质量高，数量4张。');
    });

    it('user sees a custom size reduced to its ratio', () => {
        expect(imageSettingsPrompt({ size: '1280x720', count: 2 })).toBe(
            '比例16:9，质量自动，数量2张。'
        );
    });

    it('user sees the automatic parameters when only the count is set', () => {
        expect(imageSettingsPrompt({ count: 2 })).toBe('比例自动，质量自动，数量2张。');
        expect(imageSettingsPrompt({})).toBe('比例自动，质量自动，数量1张。');
    });

    it('user sees a masked edit called out', () => {
        expect(
            imageSettingsPrompt({
                size: '1024x1536',
                quality: 'low',
                region: {
                    attachmentId: 'image-1',
                    mask: new Uint8Array(),
                },
            })
        ).toBe('比例2:3，质量低，数量1张，局部编辑。');
    });

    it('user sees no image settings suffix for a language turn', () => {
        expect(imageSettingsPrompt(undefined)).toBe('');
    });

    it('user reopens an older image prompt then the generated settings suffix is removed exactly once', () => {
        const settings = { size: '1536x864' as const, quality: 'high' as const, count: 4 };
        const prompt = 'A paper kite\n\n比例16:9，质量高，数量4张。';
        expect(withoutImageSettingsPrompt(prompt, settings)).toBe('A paper kite');
        expect(withoutImageSettingsPrompt('A paper kite\n\nKeep this', settings)).toBe(
            'A paper kite\n\nKeep this'
        );
    });
});
