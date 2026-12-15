// Copyright (c) 2026. 千诚. Licensed under GPL v3

import type { SessionStatusReminderKind } from '@/app/api/agent/history';
import type { GeneralSettingKey, GeneralSettingValue } from '@/app/api/settings/preferences';
import type {
    AppUpdateCheckResult,
    AppUpdateNotificationAction,
} from '@/app/api/updates/contracts';
import type { SearchKeybindingActionId } from '@/config/searchKeybindings';
import type {
    KnowledgeIndexPhase,
    KnowledgeIndexProgress,
} from '@/modules/knowledge/public';
import type { WebSearchActivityEvent } from '@/modules/tools/public';

export type { SessionStatusReminderKind } from '@/app/api/agent/history';
export type { GeneralSettingKey, GeneralSettingValue } from '@/app/api/settings/preferences';
export type { WebSearchActivityEvent } from '@/modules/tools/public';

/**
 * 事件类型定义
 *
 * 所有应用级事件都在这里定义，以确保类型安全。
 */

// ==================== 事件名称枚举 ====================

/**
 * 应用事件名称枚举
 * 使用这些常量而不是硬编码字符串
 */
export enum AppEvent {
    WEB_SEARCH_ACTIVITY = 'web-search:activity',
    // MCP 事件
    MCP_STATUS = 'mcp:status',

    // 设置事件
    SETTINGS_GENERAL_UPDATED = 'settings:general-updated',
    AI_MODELS_UPDATED = 'ai-models:updated',
    APP_UPDATE_CHECKED = 'app-update:checked',
    APP_UPDATE_NOTIFICATION_ACTION = 'app-update:notification-action',

    // 窗口事件
    WINDOW_FOCUS = 'window:focus',
    WINDOW_RESIZE = 'window:resize',
    SETTINGS_WINDOW_OPENED = 'settings-window-opened',
    SETTINGS_SHOW_UPDATES = 'settings-show-updates',
    SETTINGS_SHOW_MODELS = 'settings-show-models',

    // 资源事件
    FONT_READY = 'font:ready',

    SEARCH_SURFACE_SHOWN = 'search-surface-shown',
    SEARCH_SURFACE_HIDDEN = 'search-surface-hidden',
    SEARCH_SURFACE_PREPARE = 'search-surface-prepare',
    SEARCH_SURFACE_COMMAND = 'search-surface-command',
    SESSION_TASK_STATUS_CHANGED = 'session:task:status-changed',
    COMPUTER_USE_STOPPED = 'computer-use-stopped',
    /** 流式响应过程中的用量进度（节流发送，仅供实时面板使用） */
    SESSION_TASK_USAGE_PROGRESS = 'session:task:usage-progress',
    SESSION_STATUS_REMINDER_ACTION = 'session-status-reminder:action',

    // 快捷键捕获事件
    SHORTCUT_CAPTURE_SYSTEM_KEY = 'shortcut-capture-system-key',

    // 知识库索引事件
    KNOWLEDGE_INDEX_PROGRESS = 'knowledge-index:progress',
    KNOWLEDGE_INDEX_CONTROL = 'knowledge-index:control',
    KNOWLEDGE_INDEX_ACK = 'knowledge-index:ack',
}

// ==================== MCP 事件 ====================

export type McpServerStatus = 'connected' | 'connecting' | 'disconnected' | 'error';

export interface McpStatusChangeEvent {
    serverId: number;
    status: McpServerStatus;
    error?: string;
}

// ==================== 设置事件 ====================

export interface SettingsGeneralUpdatedEvent {
    sourceId: string;
    windowLabel: string;
    key: GeneralSettingKey;
    value: GeneralSettingValue;
}

export interface AiModelsUpdatedEvent {
    sourceId?: string;
    updatedAt: number;
}

export interface AppUpdateCheckedEvent {
    sourceId: string;
    result: AppUpdateCheckResult;
    checkedAt: string;
}

// ==================== 窗口事件 ====================

export interface WindowFocusEvent {
    windowLabel: string;
    focused: boolean;
}

export interface WindowResizeEvent {
    windowLabel: string;
    width: number;
    height: number;
}

/**
 * How the search window group was brought to the foreground. Mirrors the native
 * `SearchSurfaceShowSource`; a shortcut, a status notification, the tray, or the
 * app's own main surface asking for it.
 */
export type SearchSurfaceShowSource = 'shortcut' | 'notification' | 'tray' | 'main';

export interface SearchSurfaceShownEvent {
    source: SearchSurfaceShowSource;
    sequence: number;
    rendererEpoch: number;
    showEpoch: number;
    hostEpoch: number;
    generation: number;
}

export interface SearchSurfaceHiddenEvent {
    reason: 'app-blur-hide' | 'manual-dismiss' | 'policy-toggle-hide';
    sequence: number;
}

export interface SearchSurfaceCommandEvent {
    actionId: SearchKeybindingActionId;
    shortcut: string;
    source: 'webview2-accelerator';
}

/**
 * 系统级快捷键（如 Alt+Space）由 WebView2 当作 system accelerator 截获，
 * 不会派发 DOM keydown，因此宿主在 accelerator 阶段直接 emit 此事件，
 * 由前端在快捷键录入模式下监听并复用普通保存路径。
 */
export interface ShortcutCaptureSystemKeyEvent {
    key: 'Space';
    alt: boolean;
    ctrl: boolean;
    shift: boolean;
}

export interface SessionStatusReminderApprovalActionPayload {
    callId: string;
    approveLabel: string;
    rejectLabel: string;
    /**
     * Opaque in-memory interaction identity captured when the reminder was built.
     * It travels with the notification so a stale OS action cannot decide a later
     * attempt that reused the same callId. Not persisted.
     */
    decisionId?: string | null;
}

export interface SessionStatusReminderPayload {
    kind: SessionStatusReminderKind;
    title: string;
    body: string;
    approval?: SessionStatusReminderApprovalActionPayload | null;
    replyPlaceholder?: string | null;
    replyLabel?: string | null;
}

export interface SessionStatusReminderActionEvent {
    sessionId: number;
    taskId: string;
    kind: SessionStatusReminderKind;
    action: 'open' | 'approve' | 'reject' | 'reply';
    callId?: string | null;
    decisionId?: string | null;
    replyText?: string | null;
}

// ==================== 资源事件 ====================

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface FontReadyEvent {
    // 空 payload，仅作为通知
}

export interface SessionTaskStatusChangedEvent {
    sessionId: number;
    taskId: string;
    status: 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';
    previousStatus: 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled' | null;
    reminder: SessionStatusReminderPayload | null;
}

/**
 * 一个正在响应（或刚刚结束）的任务。
 *
 * 供应商只在调用结束时才返回真实 token 数，所以流式期间 token 与成本
 * 是按已流入字符估算的；`streaming` 为 false 时 token 已换成实测值。
 * 成本始终是估算：真实成本要等落库时按当时定价算完才知道。
 */
export interface SessionTaskUsageProgressEvent {
    taskId: string;
    sessionId: number | null;
    modelName: string;
    /** 估算的输出 token 数 */
    outputTokens: number;
    /** 当前速度（tok/s），采样不足时为 null */
    tokensPerSecond: number | null;
    /** 自本次响应开始的耗时 */
    elapsedMs: number;
    /** 首个内容片段的延迟；未到达时为 null */
    ttftMs: number | null;
    /** 估算成本（微元）；无定价时为 null */
    estimatedCostMicros: number | null;
    /** 该任务当前是否仍在流式；聚合计数由消费方汇总 */
    streaming: boolean;
}

// ==================== 知识库索引事件 ====================

/** The window that assembled the search composition owns the build; others mirror it. */
export type KnowledgeIndexControlAction = 'poll' | 'pause' | 'resume';

export interface KnowledgeIndexControlEvent {
    action: KnowledgeIndexControlAction;
    requestId: string;
    from: string;
}

/** Index state tagged with the owner that produced it; a new owner restarts the revision. */
export interface KnowledgeIndexState {
    ownerId: string;
    revision: number;
    progress: KnowledgeIndexProgress;
}

/** The owner answers a control it handled with the state that answer produced. */
export interface KnowledgeIndexControlAckEvent extends KnowledgeIndexState {
    requestId: string;
}

export type { KnowledgeIndexPhase, KnowledgeIndexProgress };

// ==================== 事件映射 ====================

/**
 * 事件注册表，将事件名称映射到其 payload 类型
 */
export interface AppEventMap {
    [AppEvent.WEB_SEARCH_ACTIVITY]: WebSearchActivityEvent;
    // MCP 事件
    [AppEvent.MCP_STATUS]: McpStatusChangeEvent;

    // 设置事件
    [AppEvent.SETTINGS_GENERAL_UPDATED]: SettingsGeneralUpdatedEvent;
    [AppEvent.AI_MODELS_UPDATED]: AiModelsUpdatedEvent;
    [AppEvent.APP_UPDATE_CHECKED]: AppUpdateCheckedEvent;
    [AppEvent.APP_UPDATE_NOTIFICATION_ACTION]: AppUpdateNotificationAction;

    // 窗口事件
    [AppEvent.WINDOW_FOCUS]: WindowFocusEvent;
    [AppEvent.WINDOW_RESIZE]: WindowResizeEvent;
    [AppEvent.SETTINGS_WINDOW_OPENED]: null;
    [AppEvent.SETTINGS_SHOW_UPDATES]: null;
    [AppEvent.SETTINGS_SHOW_MODELS]: import('./contracts').ModelSettingsTarget;

    // 资源事件
    [AppEvent.FONT_READY]: FontReadyEvent;

    [AppEvent.SEARCH_SURFACE_SHOWN]: SearchSurfaceShownEvent;
    [AppEvent.SEARCH_SURFACE_HIDDEN]: SearchSurfaceHiddenEvent;
    [AppEvent.SEARCH_SURFACE_PREPARE]: import('@/app/api/windows/contracts').SearchSurfacePreparation;
    [AppEvent.SEARCH_SURFACE_COMMAND]: SearchSurfaceCommandEvent;
    [AppEvent.SESSION_TASK_STATUS_CHANGED]: SessionTaskStatusChangedEvent;
    [AppEvent.COMPUTER_USE_STOPPED]: string[];
    [AppEvent.SESSION_TASK_USAGE_PROGRESS]: SessionTaskUsageProgressEvent;
    [AppEvent.SESSION_STATUS_REMINDER_ACTION]: SessionStatusReminderActionEvent;

    // 快捷键捕获事件
    [AppEvent.SHORTCUT_CAPTURE_SYSTEM_KEY]: ShortcutCaptureSystemKeyEvent;

    // 知识库索引事件
    [AppEvent.KNOWLEDGE_INDEX_PROGRESS]: KnowledgeIndexState;
    [AppEvent.KNOWLEDGE_INDEX_CONTROL]: KnowledgeIndexControlEvent;
    [AppEvent.KNOWLEDGE_INDEX_ACK]: KnowledgeIndexControlAckEvent;
}
