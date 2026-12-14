import { APP_USER_AGENT } from '@/config/product';
import { createAttachmentRemoteRefs, createAttachmentRemoteRefStore } from '@/modules/attachments';
import type { ModelsModuleHost } from '@/modules/models';
import {
    createModelAdministration,
    createModelMetadata,
    createModelsModule,
    readConnectionState,
} from '@/modules/models';
import { log } from '@/platform/diagnostics';
import { createTauriFetch } from '@/platform/http';

import { createProviderRegistry } from './providers';

export function assembleModels(
    userAgent = APP_USER_AGENT,
    resolveAssistantImage?: ModelsModuleHost['resolveAssistantImage'],
    resolveAssistantImagePath?: ModelsModuleHost['resolveAssistantImagePath']
) {
    const registry = createProviderRegistry();
    const fetch = createTauriFetch(userAgent);
    const metadata = createModelMetadata({
        fetch,
        report: (error) => log.warn('[Models] Metadata refresh failed', error),
    });
    const connections = createModelsModule({
        createProvider: registry.createConnection,
        fetch,
        resolveAssistantImage,
        resolveAssistantImagePath,
        readConnectionState,
        classifyModels: metadata.classify,
        createResources: (options) =>
            createAttachmentRemoteRefs({
                ...options,
                store: createAttachmentRemoteRefStore(options),
            }),
        diagnostics: (event) => log.warn('[Models]', event),
    });
    const administration = createModelAdministration();
    return Object.freeze({
        ...connections,
        metadata,
        administration,
        async dispose() {
            await administration.dispose();
            await metadata.dispose();
            connections.dispose();
        },
    });
}
