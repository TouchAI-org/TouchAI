// STUB for the website (not from pr-920): type-only stand-in for a desktop module the vendored UI imports types from.
// Field names follow apps/desktop/src/modules/agent/contracts/history.ts.
export interface AttachmentReference {
    id: string;
    type: 'image' | 'file';
    path: string;
    originPath?: string;
    name: string;
    size?: number;
    preview?: string;
    mimeType?: string;
    supportStatus?: 'supported' | 'unsupported-image' | 'unsupported-file';
}
export interface SelectedSkill {
    name: string;
    path: string;
}
export interface InputHistoryDocument {
    type?: string;
    attrs?: Record<string, unknown>;
    content?: InputHistoryDocument[];
    text?: string;
    [key: string]: unknown;
}
export interface InputHistorySnapshot {
    text: string;
    editorDoc?: InputHistoryDocument;
    skills?: SelectedSkill[];
    [key: string]: unknown;
}
export interface UserMessageData {
    id: string;
    role: 'user';
    content: string;
    timestamp: number;
    attachments?: AttachmentReference[];
    inputSnapshot?: InputHistorySnapshot;
    sourceMessageId?: number;
    pendingDelivery?: 'steer' | 'queue';
    [key: string]: unknown;
}
