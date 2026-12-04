import { invoke } from './invoke';

export interface KnowledgeExtensionHostStatus {
    supported: boolean;
    registeredBrowsers: string[];
    hostPath: string | null;
    manifestPath: string | null;
    extensionId: string;
}

export const knowledgeExtensionHost = {
    status(): Promise<KnowledgeExtensionHostStatus> {
        return invoke('knowledge_extension_host_status');
    },
    register(): Promise<KnowledgeExtensionHostStatus> {
        return invoke('knowledge_extension_host_register');
    },
    unregister(): Promise<KnowledgeExtensionHostStatus> {
        return invoke('knowledge_extension_host_unregister');
    },
};
