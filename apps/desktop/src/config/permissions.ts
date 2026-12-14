export const TOOL_PERMISSION_MODES = ['ask', 'accept-edits', 'auto', 'full-access'] as const;

export type ToolPermissionMode = (typeof TOOL_PERMISSION_MODES)[number];
export type ToolPermissionIntent = 'read' | 'edit' | 'command' | 'external' | 'deny';
export type ToolPermissionDecision = 'allow' | 'ask' | 'deny';

export function isToolPermissionMode(value: unknown): value is ToolPermissionMode {
    return TOOL_PERMISSION_MODES.includes(value as ToolPermissionMode);
}

export function resolveToolPermissionDecision(
    mode: ToolPermissionMode,
    intent: ToolPermissionIntent,
    automaticModeSupported = false
): ToolPermissionDecision {
    if (intent === 'deny') return 'deny';
    if (intent === 'read') return 'allow';
    if (mode === 'full-access') return 'allow';
    if (mode === 'accept-edits' && intent === 'edit') return 'allow';
    if (mode === 'auto' && automaticModeSupported) return 'allow';
    return 'ask';
}
