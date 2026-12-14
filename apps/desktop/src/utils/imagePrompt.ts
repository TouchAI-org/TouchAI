import { IMAGE_SIZE_PRESETS } from '@touchai/models/catalog';

interface ImageSettingsInput {
    size?: string;
    quality?: 'low' | 'medium' | 'high';
    count?: number;
    region?: unknown;
}

const IMAGE_QUALITY_LABELS = {
    low: '低',
    medium: '中',
    high: '高',
} as const;

function greatestCommonDivisor(left: number, right: number): number {
    return right === 0 ? left : greatestCommonDivisor(right, left % right);
}

function imageSizeRatio(size: string): string {
    const preset = IMAGE_SIZE_PRESETS.find((candidate) => candidate.size === size);
    if (preset) return preset.label;
    const match = /^(\d+)x(\d+)$/.exec(size);
    if (!match) return size;
    const width = Number(match[1]);
    const height = Number(match[2]);
    const divisor = greatestCommonDivisor(width, height);
    return `${width / divisor}:${height / divisor}`;
}

export function imageSettingsPrompt(settings: ImageSettingsInput | undefined): string {
    if (!settings) return '';
    const details = [
        `比例${settings.size ? imageSizeRatio(settings.size) : '自动'}`,
        `质量${settings.quality ? IMAGE_QUALITY_LABELS[settings.quality] : '自动'}`,
        `数量${settings.count ?? 1}张`,
    ];
    if (settings.region) details.push('局部编辑');
    return `${details.join('，')}。`;
}

export function withImageSettingsPrompt(
    prompt: string,
    settings: ImageSettingsInput | undefined
): string {
    const settingsPrompt = imageSettingsPrompt(settings);
    return settingsPrompt && prompt.trim() && !prompt.includes(settingsPrompt)
        ? `${prompt}\n\n${settingsPrompt}`
        : prompt;
}

export function withoutImageSettingsPrompt(
    prompt: string,
    settings: ImageSettingsInput | undefined
): string {
    const settingsPrompt = imageSettingsPrompt(settings);
    if (!settingsPrompt) return prompt;
    const suffix = `\n\n${settingsPrompt}`;
    return prompt.endsWith(suffix) ? prompt.slice(0, -suffix.length) : prompt;
}
