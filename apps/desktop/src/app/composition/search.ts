import { listen } from '@tauri-apps/api/event';
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener';

import { createClipboardDrafts } from '@/modules/attachments';
import {
    base64ToBytes,
    bytesToBase64,
    createKnowledgeModule,
    createKnowledgeSemanticReader,
    encodeKnowledgeSemanticIndex,
    findKnowledgeMatch,
    KnowledgeError,
    KnowledgeErrorCode,
    knowledgeFingerprint,
} from '@/modules/knowledge/public';
import { createSearchHost, loadFileReferenceSuggestions } from '@/modules/search';
import { log } from '@/platform/diagnostics';
import { knowledgeModels } from '@/platform/native/knowledgeModels';
import { knowledgeOriginals } from '@/platform/native/knowledgeOriginals';
import { quickSearch } from '@/platform/native/quickSearch';
import { requireMainExecutionHost } from '@/platform/windows/execution';

export function assembleSearchWindow() {
    requireMainExecutionHost();
    const knowledge = createKnowledgeModule({
        onItemRemoved: (id) => {
            void knowledgeOriginals.delete(id).catch(() => undefined);
        },
    });
    const knowledgeSemantic = createKnowledgeSemanticReader({
        async resolveModelId() {
            const statuses = await knowledgeModels.status();
            return statuses.find((model) => model.active && model.installed)?.id ?? null;
        },
        listItems: () => knowledge.listItems(),
        embed: (modelId, texts) => knowledgeModels.embed(modelId, texts),
        async loadIndex(modelId) {
            const payload = await knowledgeModels.indexLoad(modelId).catch(() => null);
            return payload ? base64ToBytes(payload) : null;
        },
        saveIndex: (modelId, index) =>
            knowledgeModels.indexSave(
                modelId,
                index.chunks.length ? bytesToBase64(encodeKnowledgeSemanticIndex(index)) : '',
                index.chunks.length,
                index.builtAt
            ),
        reportFailure: (stage) =>
            log.warn(
                '[KnowledgeSearch] Semantic search unavailable; keyword search remains available',
                stage
            ),
    });
    const host = createSearchHost({
        files: quickSearch,
        openFile: openPath,
        revealFile: revealItemInDir,
        loadReferenceSuggestions: (limit, signal) =>
            loadFileReferenceSuggestions(quickSearch, limit, signal),
        knowledge: {
            async search(query, limit, signal) {
                if (signal.aborted) return [];
                const items = await knowledge.searchItems(query, limit);
                return items.map((item) => {
                    const match = findKnowledgeMatch(item.body, item.note, query);
                    return {
                        id: item.id,
                        title: item.title,
                        openUrl: item.open_url,
                        siteInstance: item.site_instance,
                        savedAt: item.saved_at,
                        ...(match ? { match: { ...match, source: 'lexical' as const } } : {}),
                    };
                });
            },
        },
        knowledgeSemantic,
        async readKnowledge(id) {
            const item = await knowledge.getItem(id).catch((error: unknown) => {
                if (error instanceof KnowledgeError && error.code === KnowledgeErrorCode.NotFound)
                    return null;
                throw error;
            });
            if (!item) return null;
            return {
                id: item.id,
                title: item.title,
                openUrl: item.open_url,
                siteInstance: item.site_instance,
                author: item.author,
                body: item.body,
                note: item.note,
                contentHash:
                    item.content_hash ?? (item.body ? knowledgeFingerprint(item.body) : null),
                coverage: item.coverage,
                selectorKind: item.selector_kind,
                selectorValue: item.selector_value,
                savedAt: item.saved_at,
            };
        },
    });
    const warmTimer = setTimeout(() => {
        void knowledgeSemantic.warm().catch(() => undefined);
    }, 3_000);
    const indexListener = listen('knowledge-index-invalidate', () => {
        knowledgeSemantic.invalidate();
    }).catch(() => null);
    const clipboard = createClipboardDrafts();
    return Object.freeze({
        api: host.api,
        clipboard: clipboard.api,
        dispose() {
            clearTimeout(warmTimer);
            knowledgeSemantic.dispose();
            void indexListener.then((unlisten) => unlisten?.()).catch(() => undefined);
            clipboard.dispose();
            host.dispose();
        },
    });
}
