// Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/result-panel/types.ts
export interface ResultPanelState {
    kind: 'loading' | 'empty' | 'error';
    message: string;
}

export interface ResultPanelShortcut {
    keys: readonly string[];
    label: string;
    separator?: '/' | '+';
}
