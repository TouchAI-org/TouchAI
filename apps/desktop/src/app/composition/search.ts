import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener';

import type { MiniappWindowApi } from '@/app/workflows/miniapps/contracts';
import { createMiniappLauncher } from '@/app/workflows/miniapps/launcher';
import { startMiniappSurfaceHost } from '@/app/workflows/miniapps/surfaceHost';
import { createClipboardDrafts } from '@/modules/attachments';
import { createSearchHost, loadFileReferenceSuggestions } from '@/modules/search';
import { quickSearch } from '@/platform/native/quickSearch';
import { requireMainExecutionHost } from '@/platform/windows/execution';

export function assembleSearchWindow() {
    requireMainExecutionHost();
    const host = createSearchHost({
        files: quickSearch,
        openFile: openPath,
        revealFile: revealItemInDir,
        loadReferenceSuggestions: (limit, signal) =>
            loadFileReferenceSuggestions(quickSearch, limit, signal),
    });
    const clipboard = createClipboardDrafts();
    const miniapps: NonNullable<MiniappWindowApi['search']> = Object.freeze({
        createLauncher: (review, theme, attachments) =>
            createMiniappLauncher(
                {
                    providers: { registerProvider: host.registerProvider },
                    actions: { register: host.registerAction },
                },
                review,
                theme,
                attachments
            ),
        startSurfaceHost: startMiniappSurfaceHost,
    });
    return Object.freeze({
        api: host.api,
        miniapps,
        clipboard: clipboard.api,
        dispose() {
            clipboard.dispose();
            host.dispose();
        },
    });
}
