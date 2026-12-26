import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { onScopeDispose, provide } from 'vue';

import { type ProductAnalytics, productAnalyticsApiKey } from '@/app/api/analytics/product';
import {
    DEFAULT_PRIVACY_FILTER_SETTINGS,
    DEFAULT_PRIVACY_MODEL_ID,
    type PrivacyApi,
    privacyApiKey,
} from '@/app/api/privacy';
import {
    type FileSearchItem,
    type FileSearchResult,
    filterSkillCandidates,
    type SearchApi,
    searchApiKey,
    type SearchIntent,
    type SearchMatch,
    type SearchSessionApi,
    type SearchSnapshot,
    type SkillSearchItem,
    type SkillSearchResult,
    type SkillSessionOptions,
} from '@/app/api/search/queries';
import {
    createDefaultGeneralSettings,
    type SettingsApi,
    settingsApiKey,
} from '@/app/api/settings/preferences';
import { type SearchWindowApi, searchWindowApiKey } from '@/app/api/windows/presentation';

/** The six rows the real Tauri visual baseline renders for its fixture query. */
const PREVIEW_FILES: FileSearchItem[] = [
    { name: 'Design tokens', path: 'C:/TouchAI/src/styles/tokens', source: 'file' },
    { name: 'Design system guide', path: 'C:/TouchAI/docs/design-system.md', source: 'file' },
    { name: 'Settings window', path: 'C:/TouchAI/src/views/SettingsView.vue', source: 'file' },
    { name: 'Search window', path: 'C:/TouchAI/src/views/SearchView.vue', source: 'file' },
    { name: 'Visual baselines', path: 'C:/TouchAI/e2e-tests/__snapshots__', source: 'file' },
    { name: 'Lint rules', path: 'C:/TouchAI/eslint.config.js', source: 'file' },
];

export const PREVIEW_SKILLS: SkillSearchItem[] = [
    {
        name: 'touchai-e2e-summary-with-a-long-descriptive-name',
        path: '/skills/e2e-summary/SKILL.md',
        description: 'Summarize a document in three concise points.',
        shortDescription: 'Summarize a document in three concise points.',
        directory: '/skills/e2e-summary',
        scope: 'shared',
    },
    {
        name: 'design-review',
        path: '/skills/design-review/SKILL.md',
        description: 'Review a page against the product design system.',
        shortDescription: '审查页面与设计系统的一致性',
        directory: '/skills/design-review',
        builtIn: true,
    },
    {
        name: 'deep-research',
        path: '/skills/deep-research/SKILL.md',
        description: 'Run multi-step research with source verification.',
        shortDescription: '多步检索并验证来源',
        directory: '/skills/deep-research',
        scope: 'app',
    },
];

const DOCUMENT_ICON =
    'data:image/svg+xml,' +
    encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" fill="none"><path d="M14 7.5h13l7 7V40.5H14z" stroke="#4a4039" stroke-width="2" stroke-linejoin="round"/><path d="M27 7.5v7h7" stroke="#4a4039" stroke-width="2" stroke-linejoin="round"/></svg>'
    );

const ICONLESS = new Set(['C:/TouchAI/src/styles/tokens', 'C:/TouchAI/e2e-tests/__snapshots__']);

function createFileResult(file: FileSearchItem): FileSearchResult {
    const action = { kind: 'file.open' as const, path: file.path };
    return {
        id: file.path,
        kind: 'file',
        group: 'file',
        label: file.name,
        description: file.path,
        file,
        primaryAction: action,
        completionAction: { kind: 'file.reference', item: file },
    };
}

function createSnapshot(
    epoch: number,
    query: string,
    intent: SearchIntent = 'launcher',
    skills?: SkillSessionOptions
): SearchSnapshot {
    const files = query && intent !== 'skill-reference' ? PREVIEW_FILES : [];
    const items: SearchMatch[] = files.map((file) => ({
        key: file.path,
        providerId: 'files',
        generation: 1,
        epoch,
        result: createFileResult(file),
    }));
    if (intent === 'skill-reference') {
        for (const skill of filterSkillCandidates(
            PREVIEW_SKILLS,
            query,
            skills?.selected() ?? []
        )) {
            const action = { kind: 'skill.reference' as const, skill };
            const result: SkillSearchResult = {
                id: skill.path,
                kind: 'skill',
                group: 'skill',
                label: skill.name,
                description: skill.shortDescription ?? skill.description,
                skill,
                primaryAction: action,
                completionAction: action,
            };
            items.push({
                key: skill.path,
                providerId: 'skills',
                generation: 1,
                epoch,
                result,
            });
        }
    }
    return {
        epoch,
        query,
        intent,
        items,
        providers: [
            {
                providerId: intent === 'skill-reference' ? 'skills' : 'files',
                loading: false,
                total: items.length,
                totals: { [intent === 'skill-reference' ? 'skill' : 'file']: items.length },
                capped: false,
            },
        ],
        loading: false,
    };
}

function createPreviewSession(skills?: SkillSessionOptions): SearchSessionApi {
    let snapshot = createSnapshot(0, '');
    const listeners = new Set<(next: SearchSnapshot) => void>();
    return {
        get snapshot() {
            return snapshot;
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        async search(query) {
            snapshot = createSnapshot(snapshot.epoch + 1, query.query, query.intent, skills);
            for (const listener of listeners) listener(snapshot);
            return { ...snapshot, stale: false };
        },
        async loadMore() {},
        restorePrevious() {
            return false;
        },
        resolve(match) {
            return snapshot.items.find((item) => item.key === match.key) ?? null;
        },
        async activate(match) {
            const skill = PREVIEW_SKILLS.find((skill) => skill.path === match.key);
            if (skills && skill) return skills.select(skill);
            return { status: 'completed' };
        },
        cancel() {},
        dispose() {
            listeners.clear();
        },
    };
}

const search: SearchApi = {
    readKnowledge: async () => null,
    getFileStatus: async () => ({
        provider: 'everything',
        db_loaded: true,
        index_warmed: true,
        last_refresh_ms: null,
        last_error: null,
    }),
    prepareFileIndex: async () => {},
    getImageThumbnails: async () => ({}),
    getShortcutIcons: async (paths) =>
        Object.fromEntries(
            paths.filter((path) => !ICONLESS.has(path)).map((path) => [path, DOCUMENT_ICON])
        ),
    revealFile: async () => {},
    openFileSession: () => createPreviewSession(),
    openSkillSession: (options) => createPreviewSession(options),
};

const noop = async () => {};
const settings: SettingsApi = {
    initialize: noop,
    refresh: noop,
    getSnapshot: createDefaultGeneralSettings,
    subscribe: () => () => {},
    readEffectiveValue: async () => null,
    mutate: async (key, value) => ({ status: 'committed', key, value, revision: 1 }),
};

const analytics: ProductAnalytics = {
    trackSurfaceOpened: noop,
    beginProviderConfigurationAttempt: () => ({
        handle: Promise.resolve(null),
        complete: noop,
        abandon: noop,
    }),
    runProviderConfigurationAttempt: (_attempt, run) => run(),
    runProviderConfiguration: (_input, run) => run(),
    beginSearchInteraction: async (scope) => ({
        operation: { operationId: '', enabled: false, consentEpoch: 0 },
        interactionId: 'preview',
        scope,
        startedAtMs: 0,
        settled: false,
    }),
    settleSearchInteraction: noop,
    trackSearchFeatureExposed: noop,
    selectSearchResult: noop,
    finishSearchInteraction: noop,
    runResultAction: (_action, run) => run(),
};

export function providePreviewCapabilities(privacy: Partial<PrivacyApi> = {}): void {
    const pinia = createPinia();
    setActivePinia(pinia);
    onScopeDispose(() => disposePinia(pinia));

    provide(searchApiKey, search);
    provide(settingsApiKey, settings);
    provide<Partial<PrivacyApi>>(privacyApiKey, {
        getPrivacyFilterSettings: () => DEFAULT_PRIVACY_FILTER_SETTINGS,
        getPrivacyFilterModelId: () => DEFAULT_PRIVACY_MODEL_ID,
        getPrivacyFilterFailureAction: () => 'fallback-rules',
        getReviewSnapshot: () => ({ generation: 0, annotations: [] }),
        subscribeSettings: () => noop,
        subscribeReview: () => noop,
        selectPrivacyAnnotations: () => [],
        selectRestoredPrivacyAnnotations: () => [],
        ...privacy,
    });
    provide(productAnalyticsApiKey, analytics);
    provide<Pick<SearchWindowApi, 'openSettingsWindow'>>(searchWindowApiKey, {
        openSettingsWindow: noop,
    });
}
