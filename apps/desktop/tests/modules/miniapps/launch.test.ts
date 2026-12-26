import { describe, expect, it } from 'vitest';

import {
    type MiniappEntryTarget,
    parseMiniappManifest,
    prepareMiniappEntryLaunch,
    prepareMiniappLaunch,
} from '@/modules/miniapps/index';

import {
    action,
    host,
    loanManifest,
    nextRevision,
    packageFiles,
    revision,
} from '../../fixtures/miniapps/fixtures';

function application() {
    const source = loanManifest();
    source.contributes.search = [];
    return {
        appId: 'app-loan',
        revisionId: revision,
        enabled: true,
        manifest: parseMiniappManifest(source, packageFiles),
    };
}

const target = {
    appId: 'app-loan',
    revisionId: revision,
    entryId: 'planner',
    mode: 'conversation_app' as const,
};

const options = {
    host,
    arguments: { principal: 100 },
    fixedBindings: { currency: 'CNY' },
    grantedPermissions: ['storage:instance'],
    conversationId: 42,
};

describe('given an application entry is not published in search', () => {
    it('user can invoke its declared conversation surface with an explicit target and fixed parameters', () => {
        expect(prepareMiniappEntryLaunch(application(), target, options)).toEqual({
            status: 'ready',
            target,
            entry: 'conversation.html',
            instancePolicy: 'per_invocation',
            parameters: { principal: 100, termMonths: 12, currency: 'CNY' },
            fixedKeys: ['currency'],
            conversationId: 42,
        });
    });

    it('user can explicitly open its widget while the default surface is a tool', () => {
        expect(
            prepareMiniappEntryLaunch(application(), { ...target, mode: 'desktop_widget' }, options)
        ).toEqual(expect.objectContaining({ status: 'ready', entry: 'widget.html' }));
    });

    it('user cannot launch an old search action after its search contribution is removed', () => {
        expect(() => prepareMiniappLaunch(application(), action, options)).toThrowError(
            expect.objectContaining({ code: 'STALE_RESULT' })
        );
    });

    it('user cannot launch an unregistered surface by requesting an entry directly', () => {
        const source = loanManifest();
        source.contributes.search = [];
        Reflect.deleteProperty(source.contributes.entries[0]!.modes, 'conversation_app');
        const app = { ...application(), manifest: parseMiniappManifest(source, packageFiles) };
        expect(() => prepareMiniappEntryLaunch(app, target, options)).toThrowError(
            expect.objectContaining({ code: 'MODE_UNSUPPORTED' })
        );
    });

    it.each(['constructor', '__proto__', 'toString', 'unknown'])(
        'user cannot select the undeclared mode %s through an external invocation',
        (mode) => {
            const externalTarget = { ...target, mode } as MiniappEntryTarget;
            expect(() =>
                prepareMiniappEntryLaunch(application(), externalTarget, options)
            ).toThrowError(expect.objectContaining({ code: 'MODE_UNSUPPORTED' }));
        }
    );

    it('user cannot bypass revision checks by requesting an entry directly', () => {
        expect(() =>
            prepareMiniappEntryLaunch(
                { ...application(), revisionId: nextRevision },
                target,
                options
            )
        ).toThrowError(expect.objectContaining({ code: 'STALE_RESULT' }));
    });

    it('user cannot bypass disabled state or host requirements by requesting an entry directly', () => {
        expect(() =>
            prepareMiniappEntryLaunch({ ...application(), enabled: false }, target, options)
        ).toThrowError(expect.objectContaining({ code: 'APP_UNAVAILABLE' }));
        expect(() =>
            prepareMiniappEntryLaunch(application(), target, {
                ...options,
                host: { apiVersion: '2.0.0', services: {} },
            })
        ).toThrowError(expect.objectContaining({ code: 'INCOMPATIBLE_API' }));
    });

    it('user is asked for a conversation or permission when a direct invocation lacks either', () => {
        expect(
            prepareMiniappEntryLaunch(application(), target, {
                ...options,
                conversationId: undefined,
            })
        ).toEqual({ status: 'requires-conversation' });
        expect(
            prepareMiniappEntryLaunch(application(), target, { ...options, grantedPermissions: [] })
        ).toEqual({ status: 'requires-permissions', permissions: ['storage:instance'] });
    });

    it('user keeps plans isolated when invoking the same app in different conversations', () => {
        const firstArguments = { principal: 100 };
        const first = prepareMiniappEntryLaunch(application(), target, {
            ...options,
            arguments: firstArguments,
        });
        const second = prepareMiniappEntryLaunch(application(), target, {
            ...options,
            arguments: { principal: 200 },
            conversationId: 43,
        });
        firstArguments.principal = 999;
        expect(first).toEqual(
            expect.objectContaining({
                conversationId: 42,
                parameters: { principal: 100, termMonths: 12, currency: 'CNY' },
            })
        );
        expect(second).toEqual(
            expect.objectContaining({
                conversationId: 43,
                parameters: { principal: 200, termMonths: 12, currency: 'CNY' },
            })
        );
        if (first.status !== 'ready') throw new Error('Expected a ready plan');
        expect(() => Object.assign(first.parameters, { principal: 999 })).toThrow();
    });
});
