export type SearchIntent = 'launcher' | 'file-reference' | 'skill-reference';
export type SearchGroup = 'shortcut' | 'miniapp' | 'file' | 'knowledge' | 'skill';
export type SearchInputKind = 'text' | 'file' | 'image';

/** Domain packages extend this discriminated shape with their own payloads. */
export interface SearchAction {
    readonly kind: string;
    readonly requiresConversation?: boolean;
}

export interface SearchResult<A extends SearchAction = SearchAction> {
    readonly id: string;
    readonly kind: string;
    readonly group: SearchGroup;
    readonly label: string;
    readonly description?: string;
    readonly iconSrc?: string;
    readonly disabled?: boolean;
    readonly primaryAction?: A;
    readonly completionAction?: A;
}

export interface SearchQuery {
    readonly query: string;
    readonly intent: SearchIntent;
    readonly limit?: number;
    /** Capability hints only; providers never receive draft contents or file handles. */
    readonly inputKinds?: readonly SearchInputKind[];
}

export interface SearchProviderRequest extends SearchQuery {
    readonly epoch: number;
    readonly limit: number;
    readonly cursor?: string;
    readonly signal: AbortSignal;
}

export interface SearchPage<R extends SearchResult = SearchResult> {
    readonly items: readonly R[];
    readonly nextCursor?: string;
    readonly total?: number;
    readonly totals?: Partial<Readonly<Record<SearchGroup, number>>>;
}

export interface SearchProvider<R extends SearchResult = SearchResult> {
    readonly id: string;
    readonly intents: readonly SearchIntent[];
    /** Ranking stays within this provider's groups; group order belongs to the host. */
    search(request: SearchProviderRequest): Promise<SearchPage<R>>;
}

/**
 * Where a query hit inside the saved text. Offsets are Unicode code points into the
 * stored field, so the reader and a citation resolve the same passage later.
 */
export interface KnowledgeTextMatch {
    readonly field: 'body' | 'note';
    readonly start: number;
    readonly end: number;
    readonly source: 'lexical' | 'semantic';
}

/** One locally saved knowledge item, reduced to what the result row needs. */
export interface KnowledgeSearchEntry {
    readonly id: string;
    readonly title: string;
    readonly openUrl: string;
    readonly siteInstance: string;
    readonly savedAt: string;
    readonly match?: KnowledgeTextMatch;
}

/** Search port owned by the host; the knowledge module implements it in composition. */
export interface KnowledgeSearchReader {
    search(query: string, limit: number, signal: AbortSignal): Promise<KnowledgeSearchEntry[]>;
}

/** One saved item opened inside the search card; no site request is made to read it. */
export interface KnowledgeReadResult {
    readonly id: string;
    readonly title: string;
    readonly openUrl: string;
    readonly siteInstance: string;
    readonly author: string | null;
    readonly body: string | null;
    readonly note: string | null;
    readonly contentHash: string | null;
    readonly coverage: 'pointer' | 'excerpt' | 'full';
    readonly selectorKind: string | null;
    readonly selectorValue: string | null;
    readonly savedAt: string;
    readonly match?: KnowledgeTextMatch;
}

/** A note write is answered with the stored version, never with a silent merge. */
export type KnowledgeNoteUpdateResult =
    | { readonly status: 'updated'; readonly item: KnowledgeReadResult }
    | { readonly status: 'conflict'; readonly item: KnowledgeReadResult }
    | { readonly status: 'unavailable' };

export interface SearchProviderRegistration {
    invalidate(): void;
    dispose(): void;
    readonly isDisposed: boolean;
}

export interface SearchMatch<R extends SearchResult = SearchResult> {
    readonly key: string;
    readonly providerId: string;
    readonly generation: number;
    readonly epoch: number;
    readonly result: R;
}

export interface SearchProviderState {
    readonly providerId: string;
    readonly loading: boolean;
    readonly nextCursor?: string;
    readonly total: number;
    readonly totals?: Partial<Readonly<Record<SearchGroup, number>>>;
    readonly error?: unknown;
    readonly capped: boolean;
}

export interface SearchSnapshot {
    readonly epoch: number;
    readonly query: string;
    readonly intent: SearchIntent;
    readonly items: readonly SearchMatch[];
    readonly providers: readonly SearchProviderState[];
    readonly loading: boolean;
}

/** Host-side references; a launch adapter resolves IDs into restricted handles. */
export interface SearchInputFile {
    readonly id: string;
    readonly name: string;
    readonly kind: 'file' | 'image';
}

export interface SearchActivationContext {
    readonly query: string;
    readonly intent: SearchIntent;
    readonly epoch: number;
    readonly signal: AbortSignal;
    readonly input?: {
        readonly text?: string;
        readonly files: readonly SearchInputFile[];
    };
    readonly conversation?: { readonly sessionId: number } | null;
    readonly draftVersion?: number;
}

export type SearchActionOutcome = {
    readonly status:
        | 'completed'
        | 'started'
        | 'requires-conversation'
        | 'requires-permissions'
        | 'unavailable'
        | 'failed'
        | 'cancelled'
        | 'unsupported';
};

export type SearchActionHandler<A extends SearchAction> = (
    action: A,
    context: SearchActivationContext
) => SearchActionOutcome | Promise<SearchActionOutcome>;

export interface FileSearchItem {
    name: string;
    path: string;
    source:
        | 'start_menu_user'
        | 'start_menu_common'
        | 'desktop_user'
        | 'desktop_public'
        | 'shortcut_file'
        | 'folder'
        | 'file';
}
export interface FileSearchPage {
    shortcuts: FileSearchItem[];
    files: FileSearchItem[];
    total_files: number;
    total_results: number;
    next_offset: number;
}
export interface FileSearchReader {
    searchShortcuts(query: string, limit: number, offset: number): Promise<FileSearchPage>;
    listDirectory?(query: string, limit: number, offset: number): Promise<FileSearchPage | null>;
}
export interface SkillSelection {
    name: string;
    path: string;
}
export interface SkillSearchItem extends SkillSelection {
    description: string;
    shortDescription: string | null;
    directory: string;
    disabled?: boolean;
    builtIn?: boolean;
    scope?: 'app' | 'shared';
}
export interface SearchSessionApi {
    readonly snapshot: SearchSnapshot;
    subscribe(listener: (snapshot: SearchSnapshot) => void): () => void;
    search(query: SearchQuery): Promise<SearchSnapshot & { stale: boolean }>;
    loadMore(providerId?: string): Promise<void>;
    restorePrevious(query: SearchQuery): boolean;
    resolve(match: SearchMatch): SearchMatch | null;
    activate(
        match: SearchMatch,
        operation: 'primary' | 'completion',
        context: Omit<SearchActivationContext, 'query' | 'epoch' | 'intent'>
    ): Promise<SearchActionOutcome>;
    cancel(): void;
    dispose(): void;
}
export interface FileSessionOptions {
    rank?(query: string, items: FileSearchItem[]): Promise<FileSearchItem[]>;
    fallback?(query: string): FileSearchItem[];
    recordClick?(query: string, path: string): void;
}
export interface SkillSessionOptions {
    catalog(): Promise<SkillSearchItem[]>;
    selected(): SkillSelection[];
    select(skill: SkillSelection): SearchActionOutcome;
}
export interface SearchFilePresentation {
    getStatus(): Promise<{
        provider: 'everything' | 'unavailable';
        db_loaded: boolean;
        index_warmed: boolean;
        last_refresh_ms: number | null;
        last_error: string | null;
    }>;
    prepareIndex(force?: boolean): Promise<void>;
    getImageThumbnails(paths: string[], size: number): Promise<Record<string, string>>;
    getShortcutIcons(paths: string[], size: number): Promise<Record<string, string>>;
}
export interface SearchApi {
    getFileStatus: SearchFilePresentation['getStatus'];
    prepareFileIndex: SearchFilePresentation['prepareIndex'];
    getImageThumbnails: SearchFilePresentation['getImageThumbnails'];
    getShortcutIcons: SearchFilePresentation['getShortcutIcons'];
    revealFile(path: string): Promise<void>;
    readKnowledge(id: string): Promise<KnowledgeReadResult | null>;
    updateKnowledgeNote(
        id: string,
        note: string | null,
        expectedNote: string | null
    ): Promise<KnowledgeNoteUpdateResult>;
    removeKnowledge(id: string): Promise<boolean>;
    openFileSession(options?: FileSessionOptions): SearchSessionApi;
    openSkillSession(options: SkillSessionOptions): SearchSessionApi;
}
