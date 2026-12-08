import type { AppUpdateChannel } from '@/config/appUpdate';
import type { SearchWindowDefaultSize, SearchWindowHeightMode } from '@/config/searchWindow';

export type {
    AnalyticsConsentStatus,
    AnalyticsLifecycleContext,
    AnalyticsOperationHandle,
    AnalyticsState,
    AnalyticsSubmitResult,
    AnalyticsSubmitStatus,
    AnalyticsTrackRequest,
} from './analytics-contracts';
export type { AppUpdateChannel } from '@/config/appUpdate';
export type { SearchWindowDefaultSize, SearchWindowHeightMode };

export interface DiagnosticModeStatus {
    enabled: boolean;
    expiresAtMs: number;
}

export interface DiagnosticBundleFile {
    name: string;
    bytes: number;
}

export interface DiagnosticBundlePreview {
    files: DiagnosticBundleFile[];
    totalBytes: number;
    logDirectoryFallback: boolean;
}

export interface PopupConfig {
    id: string;
    width: number;
    height: number;
}

export type BuiltInCommandShell = 'bash' | 'zsh' | 'sh' | 'pwsh' | 'powershell';

export interface BuiltInBashExecutionRequest {
    executionId: string;
    command: string;
    shell?: BuiltInCommandShell;
    workingDirectory?: string | null;
    allowedWorkingDirectories?: string[];
    /** Execution budget including preparation and output drain. Zero disables the deadline. */
    timeoutMs?: number | null;
    compactOutput?: boolean;
    rawOutput?: boolean;
}

export type BuiltInBashStreamChannel = 'stdout' | 'stderr';

export interface BuiltInBashStreamChunk {
    executionId: string;
    stream: BuiltInBashStreamChannel;
    chunk: string;
}

export interface BuiltInBashEventChunk {
    kind: 'chunk';
    executionId: string;
    stream: BuiltInBashStreamChannel;
    /** Bounded output from a publication window, possibly with a truncation marker. */
    chunk: string;
}

export interface BuiltInBashEventCompleted {
    kind: 'completed';
    executionId: string;
    response: BuiltInBashExecutionResponse;
}

export interface BuiltInBashEventFailed {
    kind: 'failed';
    executionId: string;
    error: string;
}

export type BuiltInBashEvent =
    | BuiltInBashEventChunk
    | BuiltInBashEventCompleted
    | BuiltInBashEventFailed;

export interface BuiltInBashOutputDelta {
    executionId: string;
    stream: BuiltInBashStreamChannel;
    chunk: string;
    stdout: string;
    stderr: string;
    combinedOutput: string;
}

export interface BuiltInBashExecutionResponse {
    command: string;
    shell: string;
    workingDirectory: string | null;
    exitCode: number | null;
    success: boolean;
    timedOut: boolean;
    cancelled: boolean;
    durationMs: number;
    stdout: string;
    stderr: string;
    combinedOutput: string;
    compressed?: boolean;
}

export interface ResizeWindowHeightParams {
    targetHeight: number;
    center?: boolean;
    animate?: boolean;
    respectManualOverride?: boolean;
}

export interface SearchWindowRegion {
    x: number;
    y: number;
    width: number;
    height: number;
    cornerRadius?: number;
    /** Paint-only shadow around the actual interactive surface, in logical pixels. */
    inputInset?: number;
}

export interface SearchSurfacePhysicalViewport {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface SearchSurfacePreparation {
    rendererEpoch: number;
    showEpoch: number;
    hostEpoch: number;
    source: 'shortcut' | 'notification' | 'tray' | 'main';
    physicalViewport: SearchSurfacePhysicalViewport;
    scaleFactor: number;
}

export interface SearchSurfaceShowStatus {
    status: 'shown';
    rendererEpoch: number;
    showEpoch: number;
    hostEpoch: number;
    generation: number;
}

export type SearchWindowRegionUpdate =
    | {
          status: 'applied';
          generation: number;
          showStatus?: SearchSurfaceShowStatus;
      }
    | {
          status: 'stale';
          requestedGeneration: number;
          activeGeneration: number;
      };

export interface SearchWindowMinimumSize {
    minWidth: number;
    minHeight: number;
    maxHeight: number | null;
}

export interface SearchPanelSize {
    width: number;
    height: number;
}

export type SearchHostPlacement =
    | 'preserve-origin'
    | 'preserve-center'
    | 'idle'
    | 'work-area'
    | 'restore';

export interface SearchPanelResizeCommit {
    from: SearchPanelSize;
    to: SearchPanelSize;
    /** Renderer-owned content/viewport resize; keep native height mode Auto. */
    auto?: boolean;
    /** One-shot session-open measurement may clear a stale native manual override. */
    respectManualOverride?: boolean;
    /** Placement intent; Windows keeps the desktop host stationary for every intent. */
    placement?: SearchHostPlacement;
    /** Physical origin of the panel's shadow envelope, used to select its display. */
    physicalOrigin?: { x: number; y: number };
    /** Keep pointer coordinates stable until the resize gesture is committed or cancelled. */
    deferScale?: boolean;
}

export interface SearchWindowState {
    defaults: SearchWindowDefaultSize;
    currentWidth: number;
    currentHeight: number;
    heightMode: SearchWindowHeightMode;
    monitorHost: boolean;
    /** Physical pixels per CSS pixel, including the search WebView's monitor compensation. */
    rendererScaleFactor?: number;
    /** Select the panel's display even when the stationary host occupies several monitors. */
    physicalPanelCenter?: { x: number; y: number };
}

export type SessionStatusReminderNotificationKind = 'completed' | 'failed' | 'waiting_approval';

export interface SessionStatusReminderNotificationApprovalPayload {
    callId: string;
    approveLabel: string;
    rejectLabel: string;
    /** Opaque interaction identity returned with the notification action. Not persisted. */
    decisionId?: string | null;
}

export interface SessionStatusReminderNotificationPayload {
    title: string;
    body: string;
    sessionId: number;
    taskId: string;
    kind: SessionStatusReminderNotificationKind;
    approval?: SessionStatusReminderNotificationApprovalPayload | null;
    openLabel?: string | null;
    replyPlaceholder?: string | null;
    replyLabel?: string | null;
}

export type TrayStatusIndicator = SessionStatusReminderNotificationKind;

export interface RuntimeInfo {
    isE2eTestMode: boolean;
    isUiPreviewMode: boolean;
}

export interface AppUpdateInfo {
    version: string;
    fileName: string;
    notes: string | null;
    /** Planned bytes Velopack transfers before applying local patches. */
    sizeBytes: number | null;
    downloadKind?: 'delta' | 'full' | null;
}

export interface AppUpdateInstallAnalytics {
    updateOperationId: string;
    source: 'background' | 'user' | 'other';
    /** Original native operation captured at update check start. */
    operationId?: string;
}

export interface AppUpdateNotificationAction {
    action: 'open' | 'update' | 'ignore';
    channel: AppUpdateChannel;
    version: string;
}

export interface AppUpdateNotificationPayload {
    channel: AppUpdateChannel;
    version: string;
    title: string;
    body: string;
    updateLabel: string;
    ignoreLabel: string;
}

export interface AppUpdateRequirement {
    required: boolean;
    minimumSupportedVersion: string | null;
    requiredSeverity: 'critical' | 'security' | 'recommended' | string | null;
    requiredReason: string | null;
    targetSatisfiesRequirement: boolean;
}

export interface AppUpdateDownload {
    kind: 'installer' | 'fullPackage' | 'deltaPackage' | 'updatePackage' | 'asset' | string;
    name: string;
    url: string;
    sizeBytes: number | null;
}

export interface AppUpdateChannelLatest {
    version: string;
    tag: string;
    releaseUrl: string;
    publishedAt: string | null;
    prerelease: boolean;
    releaseNotes: string | null;
    releaseNotesByLocale?: Record<string, string>;
    releaseHistory?: AppUpdateChannelReleaseNote[];
    downloads: AppUpdateDownload[];
}

export interface AppUpdateChannelReleaseNote {
    version: string;
    publishedAt: string | null;
    releaseNotes: string | null;
    releaseNotesByLocale?: Record<string, string>;
}

export type AppUpdateCheckResult =
    | {
          status: 'available';
          channel: AppUpdateChannel;
          currentVersion: string;
          latest: AppUpdateChannelLatest | null;
          update: AppUpdateInfo;
          requirement: AppUpdateRequirement;
      }
    | {
          status: 'not_available';
          channel: AppUpdateChannel;
          currentVersion: string;
          latest: AppUpdateChannelLatest | null;
          requirement: AppUpdateRequirement;
      }
    | {
          status: 'unsupported';
          channel: AppUpdateChannel;
          currentVersion: string | null;
          latest: AppUpdateChannelLatest | null;
          reason: 'not_installed' | 'platform_unsupported' | 'updater_unavailable';
          message: string;
          requirement: AppUpdateRequirement;
      };

export interface TauriLogPayload {
    level: number;
    message: string;
    location?: string;
    file?: string;
    line?: number;
}

export interface ObservabilityLogEnvelope {
    level: number;
    event: string;
    window?: string;
    traceId?: string;
    spanId?: string;
    msg?: string;
    attrs: Record<string, string | number | boolean>;
}

export type ClipboardPayloadFragment =
    | {
          type: 'text';
          text: string;
      }
    | {
          type: 'image';
          path: string;
      }
    | {
          type: 'file';
          path: string;
      };

export interface ClipboardHtmlImage {
    source: string;
    path: string | null;
}

export interface ClipboardPayload {
    snapshotId: string;
    observedAt: number;
    text: string | null;
    html?: string | null;
    htmlSourceUrl?: string | null;
    htmlImages?: ClipboardHtmlImage[];
    imagePaths: string[];
    filePaths: string[];
    fragments?: ClipboardPayloadFragment[];
}

export interface QuickShortcutItem {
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

export interface QuickSearchFileItem {
    name: string;
    path: string;
}

export interface QuickSearchStatus {
    provider: 'everything' | 'unavailable';
    db_loaded: boolean;
    index_warmed: boolean;
    last_refresh_ms: number | null;
    last_error: string | null;
}

export interface QuickSearchResult {
    shortcuts: QuickShortcutItem[];
    files: QuickShortcutItem[];
    total_files: number;
    total_results: number;
    next_offset: number;
}

export interface BrowserStartRequest {
    headless?: boolean | null;
    startupUrl?: string | null;
    browserExecutablePath?: string | null;
    browserDataPath?: string | null;
    fingerprintMode?: 'off' | 'balanced' | null;
    fingerprintLocale?: string | null;
    fingerprintTimezone?: string | null;
    fingerprintUserAgent?: string | null;
    fingerprintWindowSize?: string | null;
    fingerprintStealthScript?: boolean | null;
}

export interface BrowserInstalledBrowser {
    id: string;
    name: string;
    path: string;
}

export interface BrowserExistingSession {
    id: string;
    label: string;
    endpoint: string;
    browserName: string;
    currentUrl?: string | null;
    title?: string | null;
    tabs: Array<Record<string, unknown>>;
}

export interface BrowserConnectExistingRequest {
    endpoint: string;
}

export interface BrowserNavigationRequest {
    url: string;
    tabId?: string | null;
}

export interface BrowserTabRequest {
    tabId?: string | null;
}

export type BrowserObserveOperation = 'state' | 'snapshot' | 'screenshot';

export interface BrowserObserveRequest {
    operation: BrowserObserveOperation;
    tabId?: string | null;
    includeConsole?: boolean | null;
    includeNetwork?: boolean | null;
}

export type BrowserActOperation =
    | 'click'
    | 'type'
    | 'fill'
    | 'fill_form'
    | 'press_key'
    | 'scroll'
    | 'wait';

export interface BrowserActRequest {
    action: BrowserActOperation;
    tabId?: string | null;
    ref?: string | null;
    refId?: string | null;
    targetRef?: string | null;
    navigationToken?: string | null;
    text?: string | null;
    value?: string | null;
    fields?: Array<Record<string, unknown>> | null;
    key?: string | null;
    deltaX?: number | null;
    deltaY?: number | null;
    timeoutMs?: number | null;
}

export type BrowserStatusResponse = Record<string, unknown>;
export type BrowserSessionResponse = Record<string, unknown>;
export type BrowserConnectExistingResponse = Record<string, unknown>;
export type BrowserObserveResponse = Record<string, unknown>;
export type BrowserActResponse = Record<string, unknown>;

/** Raw driver status payload returned by the native computer use commands. */
export interface ComputerUseDriverStatus {
    abi_version: string | null;
    binary: string | null;
    driver_version: string | null;
    installed_size_bytes?: number | null;
    error: string | null;
    installed: boolean;
    metadata?: Record<string, unknown> | null;
}

/** Driver update check result returned by the native command. */
export interface ComputerUseUpdateInfo {
    current: string;
    latest: string | null;
    update_available: boolean;
    error: string | null;
}
