// Copyright (c) 2026. 千诚. Licensed under GPL v3.

import { listen } from '@tauri-apps/api/event';

import { createKnowledgeModule, type KnowledgeItemInput } from '@/modules/knowledge/public';
import { log } from '@/platform/diagnostics';
import { invoke } from '@/platform/native/invoke';
import { knowledgeOriginals } from '@/platform/native/knowledgeOriginals';

interface CaptureEvent {
    requestId: string;
    payload: KnowledgeItemInput;
}

/**
 * The browser bridge only delivers one request at a time. Saving here is the sole write
 * path; the native side waits for this ack and never retries by itself.
 */
export function initializeKnowledgeBridge(label: string | null) {
    if (label !== 'main') return { dispose() {} };
    const knowledge = createKnowledgeModule({
        onItemRemoved: (id) => {
            void knowledgeOriginals.delete(id).catch(() => undefined);
        },
    });
    let disposed = false;

    const pending = listen<CaptureEvent>('knowledge-capture', async ({ payload }) => {
        if (disposed) return;
        const { requestId, payload: capture } = payload ?? {};
        if (!requestId) return;
        try {
            const saved = await knowledge.saveItem(capture);
            await invoke('knowledge_capture_result', {
                requestId,
                itemId: saved.item.id,
                alreadySaved: !saved.created,
            });
        } catch (error) {
            const code =
                error && typeof error === 'object' && 'code' in error
                    ? String((error as { code: unknown }).code)
                    : 'capture-failed';
            log.warn('[Knowledge] Capture was not saved', error);
            await invoke('knowledge_capture_result', {
                requestId,
                code,
                alreadySaved: false,
            }).catch(() => undefined);
        }
    });

    pending.catch((error) => {
        log.warn('[Knowledge] Capture listener is unavailable', error);
    });

    return {
        dispose() {
            disposed = true;
            void pending.then((unlisten) => unlisten()).catch(() => undefined);
        },
    };
}
