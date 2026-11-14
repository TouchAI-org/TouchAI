import { open } from '@tauri-apps/plugin-dialog';

export function openAttachmentFiles(): Promise<string[] | null> {
    return open({ multiple: true, directory: false });
}

export const dialog = { openAttachmentFiles } as const;
