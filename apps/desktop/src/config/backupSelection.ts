import type { BackupSelection, ImportMode } from '@/contracts/backup';

export function backupSelection(mode: ImportMode): BackupSelection {
    if (typeof mode === 'object') return { ...mode.selected };
    return {
        preferences: mode !== 'chat_only',
        models: mode !== 'chat_only',
        tools: mode !== 'chat_only',
        mcp: mode !== 'chat_only',
        browser: mode !== 'chat_only',
        webSearch: mode !== 'chat_only',
        computerUse: mode !== 'chat_only',
        conversations: mode !== 'settings_only',
        searchHistory: mode !== 'settings_only',
        knowledge: mode === 'full',
    };
}

export function backupMode(selection: BackupSelection): ImportMode | null {
    const settingsChoices = [
        selection.preferences,
        selection.models,
        selection.tools,
        selection.mcp,
        selection.browser,
        selection.webSearch,
        selection.computerUse,
    ];
    const settings = settingsChoices.every(Boolean);
    const chatData = selection.conversations && selection.searchHistory;
    const data = chatData && selection.knowledge;
    if (settings && data) return 'full';
    if (settings && !selection.conversations && !selection.searchHistory && !selection.knowledge)
        return 'settings_only';
    if (chatData && !selection.knowledge && !settingsChoices.some(Boolean)) return 'chat_only';
    return Object.values(selection).some(Boolean) ? { selected: { ...selection } } : null;
}
