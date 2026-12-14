import { describe, expect, it } from 'vitest';

import { resolveToolPermissionDecision } from '@/config/permissions';

describe('user controls tool permissions', () => {
    it('user sees commands require approval when using needs approval', () => {
        expect(resolveToolPermissionDecision('ask', 'command')).toBe('ask');
    });

    it('user sees reads continue without approval when using needs approval', () => {
        expect(resolveToolPermissionDecision('ask', 'read')).toBe('allow');
    });

    it('user sees edits auto-approved but commands still ask in accept edits mode', () => {
        expect(resolveToolPermissionDecision('accept-edits', 'edit')).toBe('allow');
        expect(resolveToolPermissionDecision('accept-edits', 'command')).toBe('ask');
    });

    it('user still sees approval when automatic mode is unsupported', () => {
        expect(resolveToolPermissionDecision('auto', 'external')).toBe('ask');
    });

    it('user sees automatic actions approved only when the provider supports them', () => {
        expect(resolveToolPermissionDecision('auto', 'external', true)).toBe('allow');
    });

    it('user keeps a hard denial even when full access is selected', () => {
        expect(resolveToolPermissionDecision('full-access', 'deny')).toBe('deny');
    });

    it('user sees commands run without approval in full access mode', () => {
        expect(resolveToolPermissionDecision('full-access', 'command')).toBe('allow');
    });
});
