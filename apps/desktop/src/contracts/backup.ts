export interface BackupSelection {
    preferences: boolean;
    models: boolean;
    tools: boolean;
    mcp: boolean;
    browser: boolean;
    webSearch: boolean;
    computerUse: boolean;
    conversations: boolean;
    searchHistory: boolean;
    knowledge: boolean;
}

export type ImportMode = 'chat_only' | 'settings_only' | 'full' | { selected: BackupSelection };
