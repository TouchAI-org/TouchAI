import { createMiniappAuthoring } from '@/app/workflows/miniapps/authoring';
import { miniappConversations } from '@/app/workflows/miniapps/conversationHost';
import {
    reconcileMiniappResults,
    requestMiniappConversation,
} from '@/app/workflows/miniapps/conversationResults';
import { eventService } from '@/app/workflows/windows/events';
import { miniappThemeSource } from '@/components/miniapps/runtimeTheme';
import {
    miniappConfiguration,
    miniappCredentials,
    miniappDrafts,
    miniappInstances,
    miniappManagement,
    miniappPackages,
    miniappPresets,
    miniappRuntime,
} from '@/modules/miniapps';

export function assembleMiniappsWindow() {
    return Object.freeze({
        miniappConfiguration,
        miniappCredentials,
        miniappDrafts,
        miniappInstances,
        miniappManagement,
        miniappPackages,
        miniappPresets,
        miniappRuntime,
        miniappConversations,
        reconcileMiniappResults,
        requestMiniappConversation,
        events: eventService,
    });
}

export function assembleMiniappAuthoring() {
    return createMiniappAuthoring({
        visualInstructions: async () =>
            (await import('@/components/visualReply/library')).visualReplyInstructions,
        theme: miniappThemeSource.read,
    });
}
