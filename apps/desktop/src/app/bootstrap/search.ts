import { assembleSearchWindow } from '@/app/composition/search';

import { initializeKnowledgeBridge } from './knowledge';

export function initializeSearchWindow(label: string | null) {
    if (label !== 'main')
        return Object.freeze({ api: undefined, clipboard: undefined, dispose() {} });
    const host = assembleSearchWindow();
    const bridge = initializeKnowledgeBridge(label);
    return Object.freeze({
        api: host.api,
        clipboard: host.clipboard,
        dispose() {
            host.dispose();
            bridge.dispose();
        },
    });
}
