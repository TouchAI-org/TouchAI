// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { type MiniappMode, type MiniappsApi, parseMiniappManifest } from '@/app/api/miniapps';
import { sanitizeArtifactHtml } from '@/utils/visualReply/iframe';

/** Convert the displayed source, never a guest DOM or its live state. */
export async function saveArtifactMiniappDraft(
    html: string,
    name: string,
    mode: MiniappMode,
    miniappDrafts: MiniappsApi['miniappDrafts']
) {
    const title = name.trim();
    const manifest = parseMiniappManifest(
        {
            manifestVersion: 1,
            id: `local.artifact-${crypto.randomUUID()}`,
            name: title,
            version: '1.0.0',
            hostApi: '^1.0.0',
            runtime: { kind: 'html' },
            data: { schemaVersion: 1 },
            permissions: [],
            contributes: {
                entries: [
                    {
                        id: 'main',
                        title,
                        defaultMode: mode,
                        modes: {
                            [mode]: {
                                entry: 'index.html',
                                instancePolicy:
                                    mode === 'conversation_app' ? 'per_invocation' : 'reuse',
                                ...(mode === 'desktop_widget'
                                    ? { sizePresets: ['square-small', 'square-medium'] }
                                    : {}),
                            },
                        },
                    },
                ],
                search: [{ id: 'open', entryId: 'main', mode, keywords: [], accepts: [] }],
            },
        },
        ['index.html']
    );
    const source = sanitizeArtifactHtml(html);
    return miniappDrafts.save(null, manifest, {
        'index.html': `<!doctype html><html><head><meta charset="utf-8"></head><body>${source}</body></html>`,
    });
}
