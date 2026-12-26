// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { ask } from '@tauri-apps/plugin-dialog';

import { invoke } from '@/platform/native/invoke';

import type { DatabaseImportMode } from './database';

export interface NativeMiniappSelectedFile {
    readonly id: string;
    readonly attachmentId: number;
    readonly hash: string;
}

export interface NativeMiniappPackage {
    readonly packagePath: string;
    readonly digest: string;
    readonly manifest: unknown;
    readonly files: readonly string[];
    readonly totalBytes: number;
}

export interface NativeMiniappDiagnostic {
    readonly packagePath: string;
    readonly code:
        | 'PACKAGE_UNREADABLE'
        | 'UNSAFE_PACKAGE'
        | 'INVALID_MANIFEST'
        | 'PACKAGE_LIMIT'
        | 'SCAN_LIMIT';
}

export interface NativeMiniappInspection {
    readonly packages: readonly NativeMiniappPackage[];
    readonly diagnostics: readonly NativeMiniappDiagnostic[];
    readonly truncated: boolean;
}

export interface NativeMiniappEntryRequest {
    readonly packagePath: string;
    readonly digest: string;
    readonly entryId: string;
    readonly mode: string;
    readonly arguments: unknown;
    readonly fixedBindings: unknown;
}

export interface NativeMiniappPreparedEntry {
    readonly digest: string;
    readonly entry: string;
    readonly html: string;
    readonly parameters: unknown;
    readonly fixedKeys: readonly string[];
}

export interface NativeMiniappInstallRequest {
    readonly packagePath: string;
    readonly digest: string;
}
export interface NativeMiniappUpdateRequest extends NativeMiniappInstallRequest {
    readonly appId: string;
    readonly expectedGeneration: number;
}
export interface NativeMiniappRollbackRequest {
    readonly appId: string;
    readonly expectedGeneration: number;
    readonly revision: string;
}
export interface NativeMiniappEnableRequest {
    readonly appId: string;
    readonly expectedGeneration: number;
    readonly enabled: boolean;
    readonly permissions: readonly string[];
}
export interface NativeMiniappActivation {
    readonly formatVersion: number;
    readonly appId: string;
    readonly generation: number;
    readonly displayName: string;
    readonly enabled: boolean;
    readonly archived?: boolean;
    readonly activeRevision: string;
    readonly grants: { readonly revision: string; readonly permissions: readonly string[] };
    readonly retainedGrants?: readonly {
        readonly revision: string;
        readonly permissions: readonly string[];
    }[];
}
export interface NativeMiniappInstalledApp {
    readonly record: NativeMiniappActivation;
    readonly package: NativeMiniappPackage;
    readonly revisions: readonly { readonly digest: string; readonly version: string }[];
}
export interface NativeMiniappInstallations {
    readonly apps: readonly NativeMiniappInstalledApp[];
    readonly diagnostics: readonly { readonly packagePath: string; readonly code: string }[];
    readonly truncated: boolean;
}

export const miniapps = {
    readConfiguration(appId: string, revisionId: string): Promise<unknown> {
        return invoke('miniapp_read_configuration', { appId, revisionId });
    },
    saveConfiguration(request: {
        appId: string;
        revisionId: string;
        schemaDigest: string;
        expectedGeneration: number;
        overrides: unknown;
    }): Promise<unknown> {
        return invoke('miniapp_save_configuration', { request });
    },
    claimSurface(): Promise<unknown> {
        return invoke('miniapp_claim_surface');
    },
    surfaceActive(id: string): Promise<boolean> {
        return invoke('miniapp_surface_active', { id });
    },
    launchSurface(
        id: string,
        selection: { sessionId: number; arguments: unknown; fixedBindings: unknown } | null,
        theme: unknown,
        locale: string
    ): Promise<unknown> {
        return invoke('miniapp_launch_surface', { id, selection, theme, locale });
    },
    completeSurface(
        id: string,
        result: { kind: 'conversation'; partId: number } | { kind: 'failed' | 'cancelled' }
    ): Promise<void> {
        return invoke('miniapp_complete_surface', { id, result });
    },
    exportBackup(targetPath: string): Promise<void> {
        return invoke('miniapp_export_backup', { targetPath });
    },
    importBackup(request: { sourcePath: string; mode: DatabaseImportMode }): Promise<void> {
        return invoke('miniapp_import_backup', { request });
    },
    claimAi(): Promise<unknown> {
        return invoke('miniapp_claim_ai');
    },
    aiActive(id: string): Promise<boolean> {
        return invoke('miniapp_ai_active', { id });
    },
    approveAi(id: string): Promise<void> {
        return invoke('miniapp_approve_ai', { id });
    },
    completeAi(
        id: string,
        result: { kind: 'answer'; text: string } | { kind: 'denied' | 'failed' | 'cancelled' }
    ): Promise<void> {
        return invoke('miniapp_complete_ai', { id, result });
    },
    confirmAi(
        message: string,
        title: string,
        okLabel: string,
        cancelLabel: string
    ): Promise<boolean> {
        return ask(message, { title, kind: 'info', okLabel, cancelLabel });
    },
    listCredentials(appId: string, expectedGeneration: number): Promise<unknown> {
        return invoke('miniapp_list_credentials', { appId, expectedGeneration });
    },
    saveCredential(request: {
        appId: string;
        revisionId: string;
        expectedGeneration: number;
        origin: string;
        expectedVersion: string | null;
        token: string | null;
    }): Promise<unknown> {
        return invoke('miniapp_save_credential', { request });
    },
    setArchived(request: {
        appId: string;
        expectedGeneration: number;
        archived: boolean;
    }): Promise<NativeMiniappInstalledApp> {
        return invoke('miniapp_set_archived', { request });
    },
    listPresets(appId: string, revisionId: string): Promise<unknown> {
        return invoke('miniapp_list_presets', { appId, revisionId });
    },
    savePreset(request: Readonly<Record<string, unknown>>): Promise<unknown> {
        return invoke('miniapp_save_preset', { request });
    },
    updateTheme(theme: unknown): Promise<void> {
        return invoke('miniapp_update_theme', { theme });
    },
    renameApp(request: {
        appId: string;
        expectedGeneration: number;
        displayName: string;
    }): Promise<NativeMiniappInstalledApp> {
        return invoke('miniapp_rename_app', { request });
    },
    exportPackage(request: { appId: string; expectedGeneration: number }): Promise<unknown> {
        return invoke('miniapp_export_package', { request });
    },
    restoreWindows(theme: unknown, locale: string): Promise<unknown> {
        return invoke('miniapp_restore_windows', { theme, locale });
    },
    listInstances(appId: string): Promise<unknown> {
        return invoke('miniapp_list_instances', { appId });
    },
    setMonitor(
        appId: string,
        instanceId: string,
        expectedGeneration: number,
        enabled: boolean
    ): Promise<unknown> {
        return invoke('miniapp_set_monitor', { appId, instanceId, expectedGeneration, enabled });
    },
    updateInstance(request: Readonly<Record<string, unknown>>): Promise<unknown> {
        return invoke('miniapp_update_instance', { request });
    },
    reopenWindow(
        appId: string,
        instanceId: string,
        theme: unknown,
        locale: string
    ): Promise<unknown> {
        return invoke('miniapp_reopen_window', { appId, instanceId, theme, locale });
    },
    savePlacement(appId: string, instanceId: string, expectedGeneration: number): Promise<unknown> {
        return invoke('miniapp_save_placement', { appId, instanceId, expectedGeneration });
    },
    resizeWidget(
        appId: string,
        instanceId: string,
        size: 'square-small' | 'square-medium'
    ): Promise<unknown> {
        return invoke('miniapp_resize_widget', { appId, instanceId, size });
    },
    listDrafts(): Promise<unknown> {
        return invoke('miniapp_list_drafts');
    },
    previewDraft(request: Readonly<Record<string, unknown>>, theme: unknown): Promise<unknown> {
        return invoke('miniapp_preview_draft', { request, theme });
    },
    readDraft(draftId: string): Promise<unknown> {
        return invoke('miniapp_read_draft', { draftId });
    },
    saveDraft(request: Readonly<Record<string, unknown>>): Promise<unknown> {
        return invoke('miniapp_save_draft', { request });
    },
    editApp(appId: string, expectedGeneration: number): Promise<unknown> {
        return invoke('miniapp_edit_app', { appId, expectedGeneration });
    },
    publishDraft(draftId: string, digest: string): Promise<unknown> {
        return invoke('miniapp_publish_draft', { draftId, digest });
    },
    readCatalog(): Promise<NativeMiniappInstallations> {
        return invoke('miniapp_read_catalog');
    },
    createConversation(
        sessionId: number,
        request: Readonly<Record<string, unknown>>,
        selectedFiles?: readonly NativeMiniappSelectedFile[]
    ): Promise<unknown> {
        return invoke('miniapp_create_conversation', {
            sessionId,
            request,
            ...(selectedFiles?.length ? { selectedFiles } : {}),
        });
    },
    attachConversation(partId: number, theme: unknown): Promise<unknown> {
        return invoke('miniapp_attach_conversation', { partId, theme });
    },
    listResults(partId: number): Promise<unknown> {
        return invoke('miniapp_list_results', { partId });
    },
    importPackage(): Promise<NativeMiniappPackage | null> {
        return invoke<NativeMiniappPackage | null>('miniapp_import_package');
    },
    inspectPackages(): Promise<NativeMiniappInspection> {
        return invoke<NativeMiniappInspection>('miniapp_inspect_packages');
    },
    prepareEntry(request: NativeMiniappEntryRequest): Promise<NativeMiniappPreparedEntry> {
        return invoke<NativeMiniappPreparedEntry>('miniapp_prepare_entry', { request });
    },
    listInstalled(): Promise<NativeMiniappInstallations> {
        return invoke<NativeMiniappInstallations>('miniapp_list_installed');
    },
    installPackage(request: NativeMiniappInstallRequest): Promise<NativeMiniappInstalledApp> {
        return invoke<NativeMiniappInstalledApp>('miniapp_install_package', { request });
    },
    updatePackage(request: NativeMiniappUpdateRequest): Promise<NativeMiniappInstalledApp> {
        return invoke<NativeMiniappInstalledApp>('miniapp_update_package', { request });
    },
    rollbackPackage(request: NativeMiniappRollbackRequest): Promise<NativeMiniappInstalledApp> {
        return invoke<NativeMiniappInstalledApp>('miniapp_rollback_package', { request });
    },
    setEnabled(request: NativeMiniappEnableRequest): Promise<NativeMiniappInstalledApp> {
        return invoke<NativeMiniappInstalledApp>('miniapp_set_enabled', { request });
    },
    runtimeStatus(): Promise<unknown> {
        return invoke('miniapp_runtime_status');
    },
    attach(request: Readonly<Record<string, unknown>>, theme: unknown): Promise<unknown> {
        return invoke('miniapp_attach', { request, theme });
    },
    rpc(request: unknown): Promise<unknown> {
        return invoke('miniapp_rpc', { request });
    },
    detach(nonce: string): Promise<void> {
        return invoke('miniapp_detach', { nonce });
    },
    openWindow(
        request: Readonly<Record<string, unknown>>,
        theme: unknown,
        locale: string,
        selectedFiles?: readonly NativeMiniappSelectedFile[]
    ): Promise<unknown> {
        return invoke('miniapp_open_window', {
            request,
            theme,
            locale,
            ...(selectedFiles?.length ? { selectedFiles } : {}),
        });
    },
} as const;
