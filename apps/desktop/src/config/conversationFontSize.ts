export const CONVERSATION_FONT_SIZE = { min: 12, default: 15, max: 24 } as const;

export function normalizeConversationFontSize(value: unknown): number {
    const size = typeof value === 'string' && value.trim() ? Number(value) : value;
    if (typeof size !== 'number' || !Number.isFinite(size)) return CONVERSATION_FONT_SIZE.default;
    const { min, max } = CONVERSATION_FONT_SIZE;
    return Math.min(max, Math.max(min, Math.round(size)));
}
