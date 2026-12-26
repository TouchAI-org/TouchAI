export * from './catalog';
export * from './compatibility';
export type { MiniappConfigurationSnapshot } from './configuration.io';
export type { MiniappCredentialSnapshot } from './credentials.io';
export type { MiniappDraft, MiniappDrafts } from './drafts.io';
export type {
    MiniappInstance,
    MiniappInstanceList,
    MiniappInstancePreferences,
} from './instances.io';
export * from './launch';
export type { MiniappInstallations, MiniappInstalledApp } from './management.io';
export * from './manifest';
export type { MiniappPackage, MiniappPackageInspection } from './native.io';
export * from './parameters';
export type { MiniappPreset, MiniappPresetInput, MiniappPresetSnapshot } from './presets.io';
export type { MiniappAttachment } from './runtime.io';
export * from '@/types/miniapp/conversation';
export * from '@/types/miniapp/errors';
export * from '@/types/miniapp/json';
export * from '@/types/miniapp/results';
export interface MiniappsApi {
    miniappConfiguration: typeof import('./configuration.io').miniappConfiguration;
    miniappCredentials: typeof import('./credentials.io').miniappCredentials;
    miniappDrafts: typeof import('./drafts.io').miniappDrafts;
    miniappInstances: typeof import('./instances.io').miniappInstances;
    miniappManagement: typeof import('./management.io').miniappManagement;
    miniappPackages: typeof import('./native.io').miniappPackages;
    miniappPresets: typeof import('./presets.io').miniappPresets;
    miniappRuntime: typeof import('./runtime.io').miniappRuntime;
}
