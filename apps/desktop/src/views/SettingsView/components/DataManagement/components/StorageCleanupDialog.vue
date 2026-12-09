<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import CheckboxNavigationRow from '@components/ui/checkbox/CheckboxNavigationRow.vue';
    import CheckboxOption from '@components/ui/checkbox/CheckboxOption.vue';
    import { computed, onUnmounted, ref, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import {
        SAFE_STORAGE_CATEGORIES,
        type StorageCategory,
        type StorageCategoryPart,
        type StorageCategoryPartUsage,
        type StorageCleanupSelection,
        type StorageItemsPage,
        type StorageItemsQuery,
        type StorageSummary,
        useStorageApi,
    } from '@/app/api/settings/storage';
    import { type MessageKey, t } from '@/i18n';

    import ScopeDialog from './ScopeDialog.vue';
    import type { ItemSelection } from './storageItemSelection';
    import StoragePartDetails from './StoragePartDetails.vue';
    import { cleanupPeriod, type CleanupRange, emptyRange } from './storageRange';

    const props = defineProps<{
        open: boolean;
        disabled: boolean;
        busy: boolean;
        summary: StorageSummary;
        categories: Array<{
            key: StorageCategory;
            label: string;
            value: number;
            fileCount: number;
        }>;
        formatBytes: (bytes: number) => string;
    }>();
    const emit = defineEmits<{
        close: [];
        confirm: [selection: StorageCleanupSelection];
        readingChange: [reading: boolean];
    }>();
    const partKeys: Record<StorageCategoryPart, MessageKey> = {
        images: 'settings.storage.part.images',
        documents: 'settings.storage.part.documents',
        originals: 'settings.storage.part.originals',
        referenced: 'settings.storage.part.referenced',
        unreferenced: 'settings.storage.part.unreferenced',
        screenshots: 'settings.storage.part.screenshots',
        temporary_files: 'settings.storage.part.temporaryFiles',
        cua_recordings: 'settings.storage.part.cuaRecordings',
        agent_desktop_recordings: 'settings.storage.part.agentDesktopRecordings',
        other_recordings: 'settings.storage.part.otherRecordings',
        fonts: 'settings.storage.part.fonts',
        drivers: 'settings.storage.part.drivers',
        cua_driver: 'settings.storage.part.cuaDriver',
        agent_desktop_driver: 'settings.storage.part.agentDesktopDriver',
        legacy_drivers: 'settings.storage.part.legacyDrivers',
        retired_drivers: 'settings.storage.part.retiredDrivers',
        tool_binaries: 'settings.storage.part.toolBinaries',
        skills: 'settings.storage.part.skills',
        system_skills: 'settings.storage.part.systemSkills',
        other_resources: 'settings.storage.part.otherResources',
        browser_cache: 'settings.storage.part.browserCache',
        browser_site_data: 'settings.storage.part.browserSiteData',
        browser_history: 'settings.storage.part.browserHistory',
        browser_preferences: 'settings.storage.part.browserPreferences',
        activity: 'settings.storage.logs.activity',
        crashes: 'settings.storage.part.crashes',
        settings: 'settings.storage.part.settings',
        sessions: 'settings.storage.part.sessions',
        turns: 'settings.storage.part.turns',
        usage: 'settings.storage.part.usage',
        preferences: 'settings.storage.part.preferences',
        models: 'settings.storage.part.models',
        tool_settings: 'settings.storage.part.toolSettings',
        model_usage: 'settings.storage.part.modelUsage',
        search_usage: 'settings.storage.part.searchUsage',
    };
    const partDescriptions: Partial<Record<StorageCategoryPart, MessageKey>> = {
        sessions: 'settings.storage.part.sessionsDescription',
        turns: 'settings.storage.part.turnsDescription',
        browser_site_data: 'settings.storage.part.siteDataDescription',
        skills: 'settings.storage.part.skillsDescription',
        referenced: 'settings.storage.part.referencedDescription',
        screenshots: 'settings.storage.part.referencedDescription',
        usage: 'settings.storage.part.usageDescription',
        model_usage: 'settings.storage.part.usageDescription',
        search_usage: 'settings.storage.part.usageDescription',
    };
    const protectedParts = new Set<StorageCategoryPart>([
        'settings',
        'preferences',
        'models',
        'tool_settings',
        'browser_preferences',
        'system_skills',
    ]);
    const itemParts = [
        'images',
        'documents',
        'originals',
        'referenced',
        'unreferenced',
        'screenshots',
        'temporary_files',
        'cua_recordings',
        'agent_desktop_recordings',
        'other_recordings',
        'skills',
        'activity',
        'crashes',
        'sessions',
        'turns',
    ] as const satisfies readonly StorageCategoryPart[];
    type StorageItemPart = (typeof itemParts)[number];
    const itemPartConsequenceKeys: Record<StorageItemPart, MessageKey> = {
        images: 'settings.storage.items.consequence.images',
        documents: 'settings.storage.items.consequence.documents',
        originals: 'settings.storage.items.consequence.originals',
        referenced: 'settings.storage.items.consequence.referenced',
        unreferenced: 'settings.storage.items.consequence.unreferenced',
        screenshots: 'settings.storage.items.consequence.screenshots',
        temporary_files: 'settings.storage.items.consequence.temporaryFiles',
        cua_recordings: 'settings.storage.items.consequence.cuaRecordings',
        agent_desktop_recordings: 'settings.storage.items.consequence.agentDesktopRecordings',
        other_recordings: 'settings.storage.items.consequence.otherRecordings',
        skills: 'settings.storage.items.consequence.skills',
        activity: 'settings.storage.items.consequence.activity',
        crashes: 'settings.storage.items.consequence.crashes',
        sessions: 'settings.storage.items.consequence.sessions',
        turns: 'settings.storage.items.consequence.turns',
    };
    type CleanupGroupKey = 'conversations' | 'browser' | 'activity' | 'temporary' | 'resources';
    interface CleanupRowSpec {
        key: string;
        labelKey: MessageKey;
        descriptionKey?: MessageKey;
        consequenceKey?: MessageKey;
        category: StorageCategory;
        parts: StorageCategoryPart[];
        fallbackParts?: StorageCategoryPart[];
        categoryFallback?: boolean;
    }
    interface CleanupRow extends CleanupRowSpec {
        parts: StorageCategoryPart[];
        itemParts: StorageCategoryPart[];
    }
    const groupSpecs: Array<{
        key: CleanupGroupKey;
        icon: AppIconName;
        rows: CleanupRowSpec[];
    }> = [
        {
            key: 'conversations',
            icon: 'chat-history',
            rows: [
                {
                    key: 'sessions',
                    labelKey: 'settings.storage.part.sessions',
                    descriptionKey: 'settings.storage.part.sessionsDescription',
                    category: 'database',
                    parts: ['sessions'],
                },
                {
                    key: 'attachments',
                    labelKey: 'settings.storage.row.attachments',
                    descriptionKey: 'settings.storage.row.attachmentsDescription',
                    consequenceKey: 'settings.storage.row.attachmentsConsequence',
                    category: 'attachments',
                    parts: ['images', 'documents'],
                    categoryFallback: true,
                },
                {
                    key: 'originals',
                    labelKey: 'settings.storage.part.originals',
                    category: 'attachments',
                    parts: ['originals'],
                },
            ],
        },
        {
            key: 'browser',
            icon: 'globe',
            rows: [
                {
                    key: 'browser_cache',
                    labelKey: 'settings.storage.part.browserCache',
                    category: 'browser',
                    parts: ['browser_cache'],
                },
                {
                    key: 'browser_site_data',
                    labelKey: 'settings.storage.part.browserSiteData',
                    descriptionKey: 'settings.storage.part.siteDataDescription',
                    category: 'browser',
                    parts: ['browser_site_data'],
                },
                {
                    key: 'browser_history',
                    labelKey: 'settings.storage.part.browserHistory',
                    descriptionKey: 'settings.storage.part.historyDescription',
                    category: 'browser',
                    parts: ['browser_history'],
                },
                {
                    key: 'screenshots',
                    labelKey: 'settings.storage.part.screenshots',
                    descriptionKey: 'settings.storage.part.referencedDescription',
                    category: 'temporary',
                    parts: ['screenshots'],
                },
            ],
        },
        {
            key: 'activity',
            icon: 'history',
            rows: [
                {
                    key: 'turns',
                    labelKey: 'settings.storage.part.turns',
                    descriptionKey: 'settings.storage.part.turnsDescription',
                    category: 'database',
                    parts: ['turns'],
                },
                {
                    key: 'usage_stats',
                    labelKey: 'settings.storage.row.usageStats',
                    descriptionKey: 'settings.storage.row.usageStatsDescription',
                    category: 'database',
                    parts: ['model_usage', 'search_usage'],
                    fallbackParts: ['usage'],
                },
                {
                    key: 'task_records',
                    labelKey: 'settings.storage.row.taskRecords',
                    descriptionKey: 'settings.storage.row.taskRecordsDescription',
                    consequenceKey: 'settings.storage.row.taskRecordsConsequence',
                    category: 'recordings',
                    parts: ['cua_recordings', 'agent_desktop_recordings', 'other_recordings'],
                    categoryFallback: true,
                },
                {
                    key: 'diagnostic_logs',
                    labelKey: 'settings.storage.row.diagnosticLogs',
                    descriptionKey: 'settings.storage.row.diagnosticLogsDescription',
                    consequenceKey: 'settings.storage.row.diagnosticLogsConsequence',
                    category: 'logs',
                    parts: ['activity', 'crashes'],
                    categoryFallback: true,
                },
            ],
        },
        {
            key: 'temporary',
            icon: 'copy',
            rows: [
                {
                    key: 'clipboard',
                    labelKey: 'settings.storage.category.clipboard',
                    descriptionKey: 'settings.storage.selection.descriptionClipboard',
                    category: 'clipboard',
                    parts: [],
                },
                {
                    key: 'thumbnails',
                    labelKey: 'settings.storage.category.thumbnails',
                    descriptionKey: 'settings.storage.selection.descriptionThumbnails',
                    category: 'thumbnails',
                    parts: [],
                },
                {
                    key: 'temporary_files',
                    labelKey: 'settings.storage.part.temporaryFiles',
                    descriptionKey: 'settings.storage.selection.descriptionTemporary',
                    category: 'temporary',
                    parts: ['temporary_files'],
                },
            ],
        },
        {
            key: 'resources',
            icon: 'skill',
            rows: [
                {
                    key: 'fonts',
                    labelKey: 'settings.storage.part.fonts',
                    descriptionKey: 'settings.storage.part.fontsDescription',
                    category: 'assets',
                    parts: ['fonts'],
                },
                {
                    key: 'current_drivers',
                    labelKey: 'settings.storage.row.currentDrivers',
                    descriptionKey: 'settings.storage.row.currentDriversDescription',
                    category: 'assets',
                    parts: ['cua_driver', 'agent_desktop_driver'],
                    fallbackParts: ['drivers'],
                },
                {
                    key: 'legacy_drivers',
                    labelKey: 'settings.storage.row.legacyDrivers',
                    descriptionKey: 'settings.storage.row.legacyDriversDescription',
                    category: 'assets',
                    parts: ['legacy_drivers', 'retired_drivers'],
                },
                {
                    key: 'tool_binaries',
                    labelKey: 'settings.storage.part.toolBinaries',
                    category: 'assets',
                    parts: ['tool_binaries'],
                },
                {
                    key: 'skills',
                    labelKey: 'settings.storage.part.skills',
                    descriptionKey: 'settings.storage.part.skillsDescription',
                    category: 'assets',
                    parts: ['skills'],
                },
                {
                    key: 'other_resources',
                    labelKey: 'settings.storage.part.otherResources',
                    category: 'assets',
                    parts: ['other_resources'],
                },
            ],
        },
    ];
    const unused = ref(false);
    const unusedCategories = ref(new Set<StorageCategory>());
    const selected = ref<StorageCategory[]>([]);
    const selectedParts = ref<Partial<Record<StorageCategory, StorageCategoryPart[]>>>({});
    const pickedItems = ref<Partial<Record<StorageCategoryPart, ItemSelection>>>({});
    const expandedRows = ref(new Set<string>());
    const expandedChildParts = ref(new Set<string>());
    const ranges = ref<Partial<Record<StorageCategoryPart, CleanupRange>>>({});
    const rangeOptions = ref<Partial<Record<StorageCategoryPart, string[]>>>({});
    let listingGeneration = 0;
    const snapshots = new Map<StorageCategoryPart, string>();
    const initialListings = new Map<StorageCategoryPart, Promise<unknown>>();
    const rangeStatus = ref<Partial<Record<StorageCategoryPart, 'loading' | 'failed'>>>({});
    const revisions = new Map<StorageCategoryPart, number>();
    const storage = useStorageApi();
    const pendingReads = ref(0);
    watch(
        () => pendingReads.value > 0,
        (reading) => emit('readingChange', reading),
        { immediate: true }
    );
    const blockedDetails = ref(new Set<StorageCategoryPart>());
    function setDetailsBlocked(part: StorageCategoryPart, blocked: boolean) {
        if (blocked) blockedDetails.value.add(part);
        else blockedDetails.value.delete(part);
    }
    function onDetailsBlocked(part: StorageCategoryPart, blocked: boolean) {
        setDetailsBlocked(part, blocked);
    }
    function isItemPart(part: StorageCategoryPart): part is StorageItemPart {
        return (itemParts as readonly StorageCategoryPart[]).includes(part);
    }
    function partConsequence(part: StorageCategoryPart) {
        return isItemPart(part) ? t(itemPartConsequenceKeys[part]) : undefined;
    }
    function setExpanded(row: CleanupRow, expanded: boolean) {
        if (expanded) {
            expandedRows.value.add(row.key);
            const firstSelected = row.itemParts.find((part) =>
                rowSelectedParts(row).includes(part)
            );
            if (firstSelected) setChildExpanded(row, firstSelected, true);
        } else {
            expandedRows.value.delete(row.key);
            for (const part of row.itemParts) {
                blockedDetails.value.delete(part);
                expandedChildParts.value.delete(childKey(row, part));
            }
        }
    }
    async function listItems(query: StorageItemsQuery) {
        const generation = listingGeneration;
        const pending = initialListings.get(query.part);
        if (pending) await pending;
        if (generation !== listingGeneration || !props.open)
            throw new Error('storage_snapshot_expired');
        const boundaries = [90, 30, 7].map(
            (days) => Math.floor(rangeNow.value / 1000) - days * 86400
        );
        let includeGroups = false;
        let requestedSnapshot: string | undefined;
        let request: Promise<StorageItemsPage> | undefined;
        const requestListing = () => {
            includeGroups = !query.search && !rangeOptions.value[query.part];
            requestedSnapshot = snapshots.get(query.part);
            request = storage.listItems({
                ...query,
                snapshot: requestedSnapshot,
                ...(includeGroups ? { periodBoundaries: boundaries } : {}),
            });
            if (!requestedSnapshot) initialListings.set(query.part, request);
            return request;
        };
        pendingReads.value++;
        try {
            let page: StorageItemsPage;
            try {
                page = await requestListing();
            } catch (error) {
                if (
                    !requestedSnapshot ||
                    !String(error).includes('storage_snapshot_expired') ||
                    generation !== listingGeneration ||
                    !props.open
                )
                    throw error;
                if (snapshots.get(query.part) === requestedSnapshot) {
                    snapshots.delete(query.part);
                    delete rangeOptions.value[query.part];
                }
                const renewal = initialListings.get(query.part);
                if (renewal) await renewal;
                if (generation !== listingGeneration || !props.open) throw error;
                page = await requestListing();
            }
            if (page.snapshot && generation === listingGeneration && props.open)
                snapshots.set(query.part, page.snapshot);
            if (includeGroups && page.groups && generation === listingGeneration && props.open) {
                const populated = page.groups.filter((group) => group.total > 0);
                rangeOptions.value[query.part] = [
                    ...(populated.length ? ['all'] : []),
                    ...['7', '30', '90'].filter((days) => {
                        const cutoff = Math.floor(rangeNow.value / 1000) - Number(days) * 86400;
                        return populated.some((group) => group.end !== null && group.end <= cutoff);
                    }),
                    'custom',
                ];
            }
            return page;
        } catch (error) {
            if (
                String(error).includes('storage_snapshot_expired') &&
                generation === listingGeneration &&
                snapshots.get(query.part) === requestedSnapshot
            ) {
                snapshots.delete(query.part);
                delete rangeOptions.value[query.part];
            }
            throw error;
        } finally {
            if (initialListings.get(query.part) === request) initialListings.delete(query.part);
            pendingReads.value--;
            if (generation !== listingGeneration && pendingReads.value === 0) clearListings();
        }
    }
    function clearListings() {
        snapshots.clear();
        initialListings.clear();
        void storage.clearItems().catch(() => log.warn('[Storage] Listing cache release failed'));
    }
    const rangeNow = ref(Date.now());
    const rangeFor = (part: StorageCategoryPart) => ranges.value[part] ?? emptyRange();
    const periodFor = (part: StorageCategoryPart) => cleanupPeriod(rangeFor(part), rangeNow.value);

    const usage = (category: StorageCategory) =>
        props.summary.categories.find((item) => item.id === category);
    function parts(category: StorageCategory) {
        const values = usage(category)?.parts ?? [];
        const parents = new Set(values.map((part) => part.parent).filter(Boolean));
        return values.filter(
            (part) =>
                !parents.has(part.id) &&
                !protectedParts.has(part.id) &&
                (part.bytes > 0 || part.fileCount > 0)
        );
    }
    const partSelection = (category: StorageCategory) =>
        selectedParts.value[category] ?? parts(category).map((part) => part.id);
    function partState(
        category: StorageCategory,
        part: StorageCategoryPart
    ): boolean | 'indeterminate' {
        if (!selected.value.includes(category) || !partSelection(category).includes(part))
            return false;
        const items = pickedItems.value[part];
        if (items?.count === 0) return false;
        if (items?.unused)
            return items.count === parts(category).find((entry) => entry.id === part)?.fileCount
                ? true
                : 'indeterminate';
        return items && ((!items.all && !items.periods.length) || items.excluded.length > 0)
            ? 'indeterminate'
            : true;
    }
    function categoryState(category: StorageCategory): boolean | 'indeterminate' {
        if (!selected.value.includes(category)) return false;
        if (unusedCategories.value.has(category))
            return usage(category)?.unusedFileCount === usage(category)?.fileCount
                ? true
                : 'indeterminate';
        return parts(category).some((part) => partState(category, part.id) !== true)
            ? 'indeterminate'
            : true;
    }
    const partBytes = (part: StorageCategoryPartUsage) =>
        pickedItems.value[part.id]?.bytes ?? part.bytes;
    const categoryTotalBytes = (category: StorageCategory) =>
        usage(category)?.parts?.length
            ? parts(category).reduce((sum, part) => sum + part.bytes, 0)
            : (usage(category)?.bytes ?? 0);
    function categoryBytes(category: StorageCategory) {
        if (unusedCategories.value.has(category)) return usage(category)?.reclaimableBytes ?? 0;
        const choices = parts(category);
        return choices.length
            ? choices
                  .filter((part) => partSelection(category).includes(part.id))
                  .reduce((sum, part) => sum + partBytes(part), 0)
            : categoryTotalBytes(category);
    }
    const unusedBytes = computed(() =>
        props.summary.categories.reduce(
            (sum, category) =>
                sum +
                (SAFE_STORAGE_CATEGORIES.includes(category.id) ? category.reclaimableBytes : 0),
            props.summary.databaseFreeBytes
        )
    );
    const hasUnusedFiles = computed(
        () =>
            unusedBytes.value > 0 ||
            props.summary.categories.some((category) => (category.unusedFileCount ?? 0) > 0)
    );
    const unusedState = computed<boolean | 'indeterminate'>(() => {
        const states: Array<boolean | 'indeterminate'> = [];
        if (props.summary.databaseFreeBytes > 0) states.push(unused.value);
        for (const category of SAFE_STORAGE_CATEGORIES) {
            const choices = parts(category);
            if (!choices.length && (usage(category)?.unusedFileCount ?? 0) > 0)
                states.push(unusedCategories.value.has(category) || categoryState(category));
            for (const part of choices.filter((part) => (part.unusedFileCount ?? 0) > 0)) {
                const state = partState(category, part.id);
                const items = pickedItems.value[part.id];
                const count =
                    state === false
                        ? 0
                        : !items || items.all
                          ? part.unusedFileCount!
                          : (items.unused?.count ?? items.unusedCount ?? 0) +
                            items.items.filter((item) => item.unused).length;
                const covered = Math.max(
                    0,
                    count - (items?.excluded.filter((item) => item.unused).length ?? 0)
                );
                states.push(
                    covered === 0
                        ? false
                        : covered === part.unusedFileCount
                          ? true
                          : 'indeterminate'
                );
            }
        }
        return states.length && states.every((state) => state === true)
            ? true
            : states.some((state) => state !== false)
              ? 'indeterminate'
              : false;
    });
    const explicitSelection = computed(() =>
        selected.value.some((category) =>
            !parts(category).length
                ? !unusedCategories.value.has(category)
                : partSelection(category).some(
                      (part) =>
                          !pickedItems.value[part]?.unused ||
                          pickedItems.value[part]!.items.length > 0
                  )
        )
    );
    const availableKeys = computed(
        () =>
            new Set(
                props.categories
                    .filter(
                        (category) =>
                            (category.fileCount > 0 || category.value > 0) &&
                            (!usage(category.key)?.parts?.length || parts(category.key).length > 0)
                    )
                    .map((category) => category.key)
            )
    );
    function resolveRow(spec: CleanupRowSpec): CleanupRow | null {
        if (!spec.parts.length) {
            if (!availableKeys.value.has(spec.category)) return null;
            return { ...spec, parts: [], itemParts: [] };
        }
        const available = new Map(parts(spec.category).map((part) => [part.id, part]));
        const resolved: StorageCategoryPart[] = [];
        for (const id of [...spec.parts, ...(spec.fallbackParts ?? [])]) {
            if (available.has(id) && !resolved.includes(id)) resolved.push(id);
        }
        if (resolved.length) {
            return {
                ...spec,
                parts: resolved,
                itemParts: resolved.filter(isItemPart),
            };
        }
        if (!spec.categoryFallback || available.size) return null;
        const category = usage(spec.category);
        if (!category || (category.bytes <= 0 && category.fileCount <= 0)) return null;
        return { ...spec, parts: [], itemParts: [] };
    }
    const groups = computed(() =>
        groupSpecs
            .map((group) => ({
                key: group.key,
                icon: group.icon,
                rows: group.rows
                    .map((spec) => resolveRow(spec))
                    .filter((row): row is CleanupRow => row !== null),
            }))
            .filter((group) => group.rows.length)
    );
    const allState = computed<boolean | 'indeterminate'>(() => {
        const available = [...availableKeys.value];
        if (!available.length) return false;
        const states = available.map((category) => categoryState(category));
        if (states.every((state) => state === false)) return false;
        return states.every((state) => state === true) ? true : 'indeterminate';
    });
    const allBytes = computed(() =>
        [...availableKeys.value].reduce((sum, category) => sum + categoryTotalBytes(category), 0)
    );
    const restart = computed(() => selected.value.includes('assets'));
    const estimate = computed(() =>
        selected.value.reduce(
            (sum, category) => sum + categoryBytes(category),
            unused.value && !selected.value.includes('database')
                ? props.summary.databaseFreeBytes
                : 0
        )
    );
    const onlyUnusedPart = (part: StorageCategoryPart) => {
        const items = pickedItems.value[part];
        return !!items?.unused && !items.items.some((item) => !item.unused);
    };
    function rowSelectedParts(row: CleanupRow) {
        if (!selected.value.includes(row.category)) return [];
        if (!row.parts.length) return partSelection(row.category);
        return row.parts.filter((part) => partSelection(row.category).includes(part));
    }
    function rowState(row: CleanupRow): boolean | 'indeterminate' {
        if (!row.parts.length) return categoryState(row.category);
        if (!selected.value.includes(row.category)) return false;
        const states = row.parts.map((part) => partState(row.category, part));
        if (!states.length || states.every((state) => state === false)) return false;
        return states.every((state) => state === true) ? true : 'indeterminate';
    }
    function rowBytes(row: CleanupRow) {
        if (!row.parts.length) return categoryBytes(row.category);
        return row.parts.reduce((sum, part) => {
            const usage = parts(row.category).find((entry) => entry.id === part);
            return sum + (usage ? partBytes(usage) : 0);
        }, 0);
    }
    function rowDescription(row: CleanupRow) {
        if (rowState(row) === false) return undefined;
        if (unusedCategories.value.has(row.category)) return undefined;
        const expanded = isExpandableRow(row) && expandedRows.value.has(row.key);
        if (expanded && row.itemParts.length > 0) return undefined;
        const selectedParts = rowSelectedParts(row);
        if (selectedParts.length && selectedParts.every((part) => onlyUnusedPart(part)))
            return undefined;
        if (row.consequenceKey) return t(row.consequenceKey);
        const key =
            row.descriptionKey ??
            (selectedParts.length === 1 && selectedParts[0]
                ? partDescriptions[selectedParts[0]]
                : undefined);
        return key ? t(key) : undefined;
    }
    function isExpandableRow(row: CleanupRow) {
        return row.itemParts.length > 0 || row.parts.length > 1;
    }
    function rowTestId(row: CleanupRow) {
        if (!row.parts.length) return `storage-choice-${row.category}`;
        if (row.parts.length === 1) return partTestId(row.category, row.parts[0]!);
        return `storage-row-${row.key}`;
    }
    function childKey(row: CleanupRow, part: StorageCategoryPart) {
        return `${row.key}:${part}`;
    }
    function childExpanded(row: CleanupRow, part: StorageCategoryPart) {
        return expandedChildParts.value.has(childKey(row, part));
    }
    function setChildExpanded(row: CleanupRow, part: StorageCategoryPart, expanded: boolean) {
        const key = childKey(row, part);
        if (expanded) expandedChildParts.value.add(key);
        else expandedChildParts.value.delete(key);
    }
    function toggleChild(row: CleanupRow, part: StorageCategoryPart) {
        setChildExpanded(row, part, !childExpanded(row, part));
    }
    function parentDetailParts(row: CleanupRow) {
        if (!expandedRows.value.has(row.key)) return [];
        if (row.parts.length !== 1 || row.itemParts.length !== 1) return [];
        return row.itemParts;
    }
    function selectChildPart(
        row: CleanupRow,
        part: StorageCategoryPart,
        checked: boolean | 'indeterminate'
    ) {
        selectPart(row.category, part, checked);
        if (checked === true) setChildExpanded(row, part, true);
    }
    function rowConsequence(row: CleanupRow, part?: StorageCategoryPart) {
        return row.consequenceKey
            ? t(row.consequenceKey)
            : part
              ? partConsequence(part)
              : undefined;
    }
    function partSize(category: StorageCategory, part: StorageCategoryPart) {
        const entry = parts(category).find((usage) => usage.id === part);
        return entry ? props.formatBytes(partBytes(entry)) : '';
    }
    const blocked = computed(() =>
        selected.value.some((category) =>
            partSelection(category).some(
                (part) => rangeStatus.value[part] || periodFor(part) === null
            )
        )
    );
    const hasSelection = computed(
        () =>
            (unused.value && props.summary.databaseFreeBytes > 0) ||
            selected.value.some(
                (category) =>
                    !parts(category).length ||
                    partSelection(category).some(
                        (part) => !pickedItems.value[part] || pickedItems.value[part]!.count > 0
                    )
            )
    );
    const cannotConfirm = computed(
        () =>
            props.disabled ||
            props.busy ||
            blocked.value ||
            pendingReads.value > 0 ||
            blockedDetails.value.size > 0 ||
            !hasSelection.value
    );
    function invalidate(part: StorageCategoryPart) {
        revisions.set(part, (revisions.get(part) ?? 0) + 1);
        delete rangeStatus.value[part];
    }

    watch(
        () => props.open,
        (open) => {
            if (!open) {
                listingGeneration++;
                clearListings();
                return;
            }
            unused.value = false;
            unusedCategories.value.clear();
            selected.value = [];
            selectedParts.value = {};
            pickedItems.value = {};
            expandedRows.value.clear();
            expandedChildParts.value.clear();
            blockedDetails.value.clear();
            ranges.value = {};
            rangeOptions.value = {};
            listingGeneration++;
            rangeStatus.value = {};
            for (const part of revisions.keys()) invalidate(part);
            rangeNow.value = Date.now();
            selectUnused(true);
        },
        { immediate: true }
    );

    function selectCategory(category: StorageCategory, checked: boolean | 'indeterminate') {
        unusedCategories.value.delete(category);
        selected.value = selected.value.filter((key) => key !== category);
        selectedParts.value[category] =
            checked === true ? parts(category).map((part) => part.id) : [];
        for (const part of parts(category)) {
            delete pickedItems.value[part.id];
            invalidate(part.id);
        }
        if (checked === true) {
            selected.value.push(category);
            for (const part of parts(category)) {
                if (rangeFor(part.id).value !== 'all')
                    void changeRange(category, part.id, rangeFor(part.id));
            }
        }
    }
    function selectParts(
        category: StorageCategory,
        targets: StorageCategoryPart[],
        checked: boolean | 'indeterminate'
    ) {
        const previousRanges = new Map(targets.map((part) => [part, rangeFor(part)]));
        const previous = selected.value.includes(category) ? partSelection(category) : [];
        const next = new Set(previous);
        for (const part of targets) {
            if (checked === true) {
                next.add(part);
            } else {
                next.delete(part);
                blockedDetails.value.delete(part);
            }
            delete pickedItems.value[part];
            invalidate(part);
        }
        unusedCategories.value.delete(category);
        selected.value = selected.value.filter((key) => key !== category);
        if (next.size) {
            selected.value.push(category);
            selectedParts.value[category] = [...next];
            if (checked === true) {
                for (const part of targets) {
                    const previousRange = previousRanges.get(part);
                    if (previousRange && previousRange.value !== 'all')
                        void changeRange(category, part, previousRange);
                }
            }
        } else delete selectedParts.value[category];
    }
    function selectPart(
        category: StorageCategory,
        part: StorageCategoryPart,
        checked: boolean | 'indeterminate'
    ) {
        selectParts(category, [part], checked);
    }
    function selectRow(row: CleanupRow, checked: boolean | 'indeterminate') {
        if (!row.parts.length) selectCategory(row.category, checked);
        else selectParts(row.category, row.parts, checked);
        setExpanded(row, checked === true);
    }
    function selectAll(checked: boolean | 'indeterminate') {
        unused.value = checked === true && hasUnusedFiles.value;
        for (const category of availableKeys.value) selectCategory(category, checked);
    }
    function selectUnused(checked: boolean | 'indeterminate') {
        unused.value = checked === true && hasUnusedFiles.value;
        for (const category of SAFE_STORAGE_CATEGORIES) {
            selectCategory(category, false);
            if (checked !== true) continue;
            const choices = parts(category).filter((part) => (part.unusedFileCount ?? 0) > 0);
            if (choices.length) {
                selected.value.push(category);
                selectedParts.value[category] = choices.map((part) => part.id);
                for (const part of choices) {
                    ranges.value[part.id] = emptyRange();
                    pickedItems.value[part.id] = {
                        all: false,
                        unused: { count: part.unusedFileCount!, bytes: part.reclaimableBytes },
                        items: [],
                        excluded: [],
                        periods: [],
                        bytes: part.reclaimableBytes,
                        count: part.unusedFileCount!,
                    };
                }
            } else if (!parts(category).length && (usage(category)?.unusedFileCount ?? 0) > 0) {
                selected.value.push(category);
                unusedCategories.value.add(category);
            }
        }
    }
    function initialItems(category: StorageCategory, part: StorageCategoryPart): ItemSelection {
        return (
            pickedItems.value[part] ?? {
                all: selected.value.includes(category) && partSelection(category).includes(part),
                items: [],
                excluded: [],
                periods: [],
                bytes: parts(category).find((entry) => entry.id === part)?.bytes ?? 0,
                count: parts(category).find((entry) => entry.id === part)?.fileCount ?? 0,
            }
        );
    }
    function applyItems(
        category: StorageCategory,
        part: StorageCategoryPart,
        selection: ItemSelection
    ) {
        if (selection.count === 0) {
            selectPart(category, part, false);
            delete pickedItems.value[part];
            return;
        }
        if (!selected.value.includes(category)) selected.value.push(category);
        const previous = selectedParts.value[category] ?? [];
        if (!previous.includes(part)) selectedParts.value[category] = [...previous, part];
        pickedItems.value[part] = selection;
    }
    function partTestId(category: StorageCategory, part: StorageCategoryPart) {
        return `storage-${category === 'assets' ? 'asset' : category === 'logs' ? 'log' : category}-${part}`;
    }
    async function changeRange(
        category: StorageCategory,
        part: StorageCategoryPart,
        range: CleanupRange
    ) {
        if (
            props.disabled ||
            !selected.value.includes(category) ||
            !partSelection(category).includes(part)
        )
            return;
        invalidate(part);
        const revision = revisions.get(part);
        const unusedOnly = !!pickedItems.value[part]?.unused;
        ranges.value[part] = range;
        if (!unusedOnly) delete pickedItems.value[part];
        const period = periodFor(part);
        if (period === null) return;
        rangeStatus.value[part] = 'loading';
        try {
            const page = await listItems({ category, part, period, offset: 0 });
            if (revisions.get(part) !== revision || !props.open) return;
            pickedItems.value[part] = {
                all: !period && !unusedOnly,
                items: [],
                excluded: [],
                periods: period ? [{ ...period, total: page.total, bytes: page.totalBytes }] : [],
                ...(unusedOnly
                    ? { unused: { count: page.unusedTotal ?? 0, bytes: page.unusedBytes ?? 0 } }
                    : {}),
                bytes: unusedOnly ? (page.unusedBytes ?? 0) : page.totalBytes,
                count: unusedOnly ? (page.unusedTotal ?? 0) : page.total,
                unusedCount: page.unusedTotal ?? 0,
            };
            delete rangeStatus.value[part];
        } catch {
            if (revisions.get(part) === revision && props.open) rangeStatus.value[part] = 'failed';
        }
    }
    onUnmounted(() => {
        listingGeneration++;
        clearListings();
        for (const part of revisions.keys()) invalidate(part);
    });
    function submit() {
        if (cannotConfirm.value) return;
        const selection: StorageCleanupSelection = {
            unused: unused.value && props.summary.databaseFreeBytes > 0,
            categories: selected.value.filter(
                (category) =>
                    !parts(category).length ||
                    partSelection(category).some(
                        (part) => !pickedItems.value[part] || pickedItems.value[part]!.count > 0
                    )
            ),
        };
        const unusedScopes: NonNullable<StorageCleanupSelection['unusedScopes']> = {};
        for (const category of selection.categories) {
            if (unusedCategories.value.has(category)) unusedScopes[category] = [];
            const chosen = partSelection(category).filter(
                (part) => !pickedItems.value[part] || pickedItems.value[part]!.count > 0
            );
            if (parts(category).length) (selection.parts ??= {})[category] = chosen;
            for (const part of chosen) {
                const items = pickedItems.value[part];
                if (!items) continue;
                if (items.unused) (unusedScopes[category] ??= []).push(part);
                if (items.items.length)
                    (selection.items ??= {})[part] = items.items.map((item) => item.id);
                if (items.excluded.length)
                    (selection.excludedItems ??= {})[part] = items.excluded.map((item) => item.id);
                if (!items.all && items.periods.length)
                    (selection.itemPeriods ??= {})[part] = items.periods.map(({ start, end }) => ({
                        start,
                        end,
                    }));
            }
        }
        if (Object.keys(unusedScopes).length) selection.unused = true;
        if (selection.unused) selection.unusedScopes = unusedScopes;
        emit('confirm', selection);
    }
</script>

<template>
    <ScopeDialog
        icon="trash"
        :open="open"
        :dismissible="!busy"
        :title="t('settings.storage.selection.title')"
        :description="t('settings.storage.selection.description')"
        :confirm-label="
            busy
                ? t('settings.storage.cleaning')
                : restart
                  ? t('settings.storage.selection.deleteAndRestart')
                  : explicitSelection
                    ? t('settings.storage.selection.deleteSelected')
                    : t('settings.storage.cleanup')
        "
        :confirm-variant="explicitSelection ? 'danger' : 'strong'"
        :confirm-disabled="cannotConfirm"
        :cancel-disabled="busy"
        confirm-test-id="storage-cleanup-confirm"
        cancel-test-id="storage-cleanup-cancel"
        @close="emit('close')"
        @confirm="submit"
    >
        <template #note>
            <span v-if="blocked">{{ t('settings.storage.scanning') }}</span>
            <span v-else class="inline-flex items-baseline gap-1.5">
                <span class="text-caption text-muted-foreground">
                    {{ t('settings.storage.selection.selected') }}
                </span>
                {{ ' ' }}
                <span class="text-reading leading-5 font-semibold text-text-heading tabular-nums">
                    {{ formatBytes(estimate) }}
                </span>
            </span>
        </template>

        <div class="settings-row-group divide-y divide-border-subtle">
            <CheckboxOption
                v-if="hasUnusedFiles"
                density="default"
                :label="t('settings.storage.safeCleanup')"
                :trailing="formatBytes(unusedBytes)"
                :checked="unusedState"
                :disabled="disabled"
                test-id="storage-choice-unused"
                @update:checked="selectUnused"
            />
            <CheckboxOption
                density="default"
                :label="t('settings.storage.items.all')"
                :trailing="formatBytes(allBytes)"
                :checked="allState"
                :disabled="disabled"
                test-id="storage-choice-all"
                @update:checked="selectAll"
            />
        </div>

        <section
            v-for="group in groups"
            :key="group.key"
            :aria-labelledby="`storage-group-${group.key}`"
            class="space-y-2"
        >
            <h3
                :id="`storage-group-${group.key}`"
                class="settings-section-title flex items-center gap-2"
            >
                <AppIcon :name="group.icon" class="size-4 shrink-0" aria-hidden="true" />
                {{ t(`settings.storage.selection.group.${group.key}`) }}
            </h3>
            <div class="settings-row-group divide-y divide-border-subtle">
                <div v-for="row in group.rows" :key="row.key">
                    <CheckboxNavigationRow
                        v-if="row.itemParts.length || row.parts.length > 1"
                        :expanded="expandedRows.has(row.key)"
                        :test-id="rowTestId(row)"
                        :label="t(row.labelKey)"
                        :description="rowDescription(row)"
                        :trailing="formatBytes(rowBytes(row))"
                        :checked="rowState(row)"
                        :disabled="disabled"
                        @update:checked="selectRow(row, $event)"
                        @navigate="setExpanded(row, !expandedRows.has(row.key))"
                    />
                    <CheckboxOption
                        v-else
                        :test-id="rowTestId(row)"
                        :label="t(row.labelKey)"
                        :description="rowDescription(row)"
                        :trailing="formatBytes(rowBytes(row))"
                        :checked="rowState(row)"
                        :disabled="disabled"
                        @update:checked="selectRow(row, $event)"
                    />
                    <div
                        v-if="row.parts.length > 1 && expandedRows.has(row.key)"
                        class="space-y-1 py-1"
                    >
                        <div v-for="part in row.parts" :key="part">
                            <CheckboxNavigationRow
                                v-if="row.itemParts.includes(part)"
                                nested
                                :expanded="childExpanded(row, part)"
                                :test-id="partTestId(row.category, part)"
                                :label="t(partKeys[part])"
                                :trailing="partSize(row.category, part)"
                                :checked="partState(row.category, part)"
                                :disabled="disabled"
                                @update:checked="selectChildPart(row, part, $event)"
                                @navigate="toggleChild(row, part)"
                            />
                            <CheckboxOption
                                v-else
                                :depth="1"
                                :test-id="`storage-row-part-${part}`"
                                :label="t(partKeys[part])"
                                :trailing="partSize(row.category, part)"
                                :checked="partState(row.category, part)"
                                :disabled="disabled"
                                @update:checked="selectPart(row.category, part, $event)"
                            />
                            <StoragePartDetails
                                v-if="row.itemParts.includes(part) && childExpanded(row, part)"
                                :key="`${row.key}-${part}`"
                                :category="row.category"
                                :part="part"
                                :part-label="t(partKeys[part])"
                                :selected="
                                    selected.includes(row.category) &&
                                    partSelection(row.category).includes(part)
                                "
                                :period="periodFor(part) ?? undefined"
                                :range="rangeFor(part)"
                                :range-options="rangeOptions[part] ?? ['all', 'custom']"
                                :range-status="rangeStatus[part]"
                                :invalid="periodFor(part) === null"
                                :value="initialItems(row.category, part)"
                                :format-bytes="formatBytes"
                                :consequence="rowConsequence(row, part)"
                                :disabled="disabled"
                                :suspended="!!rangeStatus[part] || periodFor(part) === null"
                                :load-items="listItems"
                                @change="applyItems(row.category, part, $event)"
                                @blocked="onDetailsBlocked"
                                @range-change="changeRange(row.category, part, $event)"
                                @retry="changeRange(row.category, part, rangeFor(part))"
                            />
                        </div>
                    </div>
                    <template v-for="part in parentDetailParts(row)" :key="part">
                        <StoragePartDetails
                            :category="row.category"
                            :part="part"
                            :part-label="t(partKeys[part])"
                            :selected="
                                selected.includes(row.category) &&
                                partSelection(row.category).includes(part)
                            "
                            :period="periodFor(part) ?? undefined"
                            :range="rangeFor(part)"
                            :range-options="rangeOptions[part] ?? ['all', 'custom']"
                            :range-status="rangeStatus[part]"
                            :invalid="periodFor(part) === null"
                            :value="initialItems(row.category, part)"
                            :format-bytes="formatBytes"
                            :consequence="rowConsequence(row, part)"
                            :disabled="disabled"
                            :suspended="!!rangeStatus[part] || periodFor(part) === null"
                            :load-items="listItems"
                            @change="applyItems(row.category, part, $event)"
                            @blocked="onDetailsBlocked"
                            @range-change="changeRange(row.category, part, $event)"
                            @retry="changeRange(row.category, part, rangeFor(part))"
                        />
                    </template>
                </div>
            </div>
        </section>
    </ScopeDialog>
</template>
