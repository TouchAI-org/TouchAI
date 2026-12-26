// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import type { AppEventMap } from '@/app/api/windows/eventContracts';
import type { AttachmentIndex } from '@/modules/attachments/public';
import type {
    MiniappInstalledApp,
    MiniappsApi,
    MiniappSearchResult,
} from '@/modules/miniapps/public';
import type {
    MiniappEntryTarget,
    MiniappInstalledSnapshot,
    MiniappLaunchAction,
    MiniappLaunchOptions,
    MiniappLaunchPlan,
} from '@/modules/miniapps/public';
import type { MiniappReference } from '@/modules/miniapps/public';
import type {
    SearchActionHandler,
    SearchActionOutcome,
    SearchActivationContext,
    SearchPage,
    SearchProvider,
    SearchProviderRegistration,
    SearchProviderRequest,
} from '@/modules/search/contracts';
import type { MiniappSearchInvocation } from '@/types/miniapp/search';

export type { MiniappSearchInvocation } from '@/types/miniapp/search';

export interface MiniappLaunchSelection {
    arguments?: unknown;
    fixedBindings?: unknown;
    conversationId?: number;
}
export interface MiniappLaunchReview {
    readonly app: MiniappInstalledApp;
    readonly target: MiniappEntryTarget;
    readonly invocation: MiniappSearchInvocation;
    readonly missingPermissions: readonly string[];
    readonly signal: AbortSignal;
    readonly initialSelection?: MiniappLaunchSelection;
}
export type ReviewMiniappLaunch = (
    request: MiniappLaunchReview
) => Promise<MiniappLaunchSelection | null>;
export interface MiniappWindowApi extends MiniappsApi {
    miniappConversations: {
        targets(): Promise<{ id: number; title: string }[]>;
        insert(
            app: MiniappInstalledApp,
            entryId: string,
            sessionId: number,
            arguments_: unknown,
            fixedBindings: unknown,
            invocationId: string,
            activation?: {
                contributionId: string;
                input?: MiniappSearchInvocation['input'];
                selectedFiles?: readonly { id: string; attachmentId: number; hash: string }[];
            }
        ): Promise<{ partId: number; reference: MiniappReference }>;
    };
    reconcileMiniappResults(partId: number, reference: MiniappReference): Promise<void>;
    requestMiniappConversation(
        partId: number,
        reference: MiniappReference,
        view: { readonly nonce: string },
        message: unknown
    ): Promise<unknown>;
    events: {
        on<K extends keyof AppEventMap & string>(
            event: K,
            callback: (payload: AppEventMap[K]) => void
        ): Promise<() => void>;
    };
    search?: {
        createLauncher(
            review: ReviewMiniappLaunch,
            theme: () => unknown,
            attachments?: () => readonly AttachmentIndex[]
        ): { start(): Promise<void>; refresh(): Promise<void>; dispose(): void };
        startSurfaceHost(
            review: ReviewMiniappLaunch,
            theme: () => unknown,
            onError: (error: unknown) => void
        ): Promise<() => void>;
    };
}

export type MiniappSearchProviderRequest = SearchProviderRequest;

export interface MiniappSearchPage extends SearchPage<MiniappSearchResult> {
    readonly total: number;
}

export interface MiniappSearchProvider extends SearchProvider<MiniappSearchResult> {
    readonly id: 'miniapps';
    readonly intents: readonly ['launcher'];
    search(request: MiniappSearchProviderRequest): Promise<MiniappSearchPage>;
}

export type MiniappSearchProviderRegistration = SearchProviderRegistration;

export interface MiniappSearchHost {
    readonly providers: {
        registerProvider(provider: MiniappSearchProvider): MiniappSearchProviderRegistration;
    };
    readonly actions: {
        register(kind: 'miniapp.launch', handler: MiniappSearchActionHandler): { dispose(): void };
    };
}

export type MiniappSearchActivation = SearchActivationContext;
export type MiniappSearchActionOutcome = SearchActionOutcome;
export type MiniappSearchActionHandler = SearchActionHandler<MiniappLaunchAction>;

export interface MiniappSearchAuthority {
    prepare(
        target: MiniappLaunchAction,
        invocation: MiniappSearchInvocation,
        signal: AbortSignal
    ): Promise<
        | (MiniappLaunchOptions & {
              readonly snapshot: MiniappInstalledSnapshot;
          })
        | null
    >;
    /** Must revalidate identity, revision, grants and bindings natively; the plan grants no authority. */
    launch(
        request: {
            readonly target: MiniappLaunchAction;
            readonly invocation: MiniappSearchInvocation;
            readonly preflight: Extract<MiniappLaunchPlan, { status: 'ready' }>;
        },
        signal: AbortSignal
    ): Promise<MiniappSearchActionOutcome>;
}
