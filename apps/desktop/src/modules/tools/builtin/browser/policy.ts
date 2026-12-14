import { resolveToolPermissionDecision, type ToolPermissionMode } from '@/config/permissions';

import type { BrowserSettingsConfig } from './configuration';

export type BrowserToolOperation =
    | 'status'
    | 'start'
    | 'stop'
    | 'current'
    | 'tabs'
    | 'screenshot'
    | 'dom'
    | 'navigate'
    | 'click'
    | 'type'
    | 'fill'
    | 'fill_form'
    | 'press_key'
    | 'scroll'
    | 'wait'
    | 'back'
    | 'forward'
    | 'reload'
    | 'connect_existing';

export interface BrowserPermissionMetadata {
    url?: string | null;
    availableSessionCount?: number | null;
}

export interface BrowserPermissionDecision {
    decision: 'allow' | 'ask' | 'deny';
    reason: string;
}

const FIXED_BROWSER_DESCRIPTIONS: Partial<Record<BrowserToolOperation, string>> = {
    status: '查看浏览器状态',
    tabs: '查看浏览器标签页',
    current: '查看当前页面',
};

export function fixedBrowserDescription(operation: BrowserToolOperation): string | null {
    return FIXED_BROWSER_DESCRIPTIONS[operation] ?? null;
}

export function requiresBrowserDescription(operation: BrowserToolOperation): boolean {
    return fixedBrowserDescription(operation) === null;
}

export function normalizeBrowserDescription(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null;
    }

    const normalized = value.replace(/\s+/g, ' ').trim();
    return normalized ? normalized : null;
}

function intentForOperation(operation: BrowserToolOperation) {
    switch (operation) {
        case 'dom':
        case 'current':
        case 'tabs':
        case 'screenshot':
        case 'status':
        case 'wait':
            return 'read' as const;
        case 'type':
        case 'fill':
        case 'fill_form':
            return 'edit' as const;
        case 'start':
        case 'stop':
        case 'navigate':
        case 'connect_existing':
        case 'click':
        case 'press_key':
        case 'scroll':
        case 'back':
        case 'forward':
        case 'reload':
            return 'external' as const;
    }
}

function hostnameFromUrl(value: string | null | undefined): string | null {
    if (!value) {
        return null;
    }

    try {
        return new URL(value).hostname.toLowerCase();
    } catch {
        return null;
    }
}

function domainMatches(hostname: string, domain: string): boolean {
    const normalizedDomain = domain.trim().toLowerCase();
    if (!normalizedDomain) {
        return false;
    }

    return hostname === normalizedDomain || hostname.endsWith(`.${normalizedDomain}`);
}

function hasDomainMatch(hostname: string | null, rules: Array<{ domain: string }>): boolean {
    return Boolean(hostname && rules.some((rule) => domainMatches(hostname, rule.domain)));
}

export function evaluateBrowserPermission(
    config: BrowserSettingsConfig,
    operation: BrowserToolOperation,
    metadata: BrowserPermissionMetadata = {},
    permissionMode: ToolPermissionMode = 'ask'
): BrowserPermissionDecision {
    if (!config.enabled) {
        return { decision: 'deny', reason: 'browser-automation-disabled' };
    }

    if (operation === 'connect_existing' && (metadata.availableSessionCount ?? 0) > 1) {
        return {
            decision: 'ask',
            reason: 'multiple-existing-browser-sessions-require-user-selection',
        };
    }

    const hostname = hostnameFromUrl(metadata.url);
    if (hasDomainMatch(hostname, config.blockedDomains)) {
        return { decision: 'deny', reason: 'domain-blocked' };
    }

    const intent = intentForOperation(operation);
    const decision = resolveToolPermissionDecision(permissionMode, intent);
    return { decision, reason: `permission-mode-${permissionMode}-${intent}` };
}
