import { describe, expect, it } from 'vitest';

import {
    createMiniappCatalog,
    parseMiniappManifest,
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

function installed() {
    return {
        appId: 'app-loan',
        revisionId: revision,
        enabled: true,
        manifest: parseMiniappManifest(loanManifest(), packageFiles),
    };
}

describe('given the host provides an installed application snapshot', () => {
    it('user finds a renamed application at the Unicode title limit and retains it after an oversized rename is rejected', () => {
        const displayName = '\u{20000}'.repeat(160);
        const catalog = createMiniappCatalog([{ ...installed(), displayName }]);
        expect(catalog.search(displayName)[0]?.primaryAction.appId).toBe('app-loan');
        expect(() => catalog.replace([{ ...installed(), displayName: displayName + 'x' }])).toThrow(
            'INVALID_SNAPSHOT'
        );
        expect(catalog.search(displayName)).toHaveLength(1);
    });

    it('user finds declared entry metadata without loading application code', () => {
        const catalog = createMiniappCatalog([installed()]);
        expect(catalog.search('还款')).toEqual([
            expect.objectContaining({
                id: 'app-loan/open-planner',
                label: 'Loan planner',
                primaryAction: action,
            }),
        ]);
        expect(catalog.search('missing')).toEqual([]);
    });

    it('user cannot find disabled applications after the host replaces the catalog', () => {
        const catalog = createMiniappCatalog([installed()]);
        catalog.replace([{ ...installed(), enabled: false }]);
        expect(catalog.search('loan')).toEqual([]);
    });

    it('user retains the old valid catalog when a duplicate or malformed snapshot is rejected', () => {
        const catalog = createMiniappCatalog([installed()]);
        expect(() => catalog.replace([installed(), installed()])).toThrowError(
            expect.objectContaining({ code: 'INVALID_SNAPSHOT' })
        );
        expect(catalog.search('loan')).toHaveLength(1);
    });

    it('user gets bounded deterministic results when several apps have matching names', () => {
        const second = { ...installed(), appId: 'app-second' };
        const catalog = createMiniappCatalog([second, installed()]);
        expect(catalog.search('loan', 1).map((item) => item.primaryAction.appId)).toEqual([
            'app-loan',
        ]);
        expect(catalog.search('loan', 2).map((item) => item.primaryAction.appId)).toEqual([
            'app-loan',
            'app-second',
        ]);
    });

    it('user keeps returned results pinned to their revision when the catalog is updated', () => {
        const catalog = createMiniappCatalog([installed()]);
        const old = catalog.search('loan')[0]!;
        catalog.replace([{ ...installed(), revisionId: nextRevision }]);
        expect(old.primaryAction.revisionId).toBe(revision);
        expect(catalog.search('loan')[0]!.primaryAction.revisionId).toBe(nextRevision);
    });
});

describe('given a user activates a registered Miniapp entry', () => {
    const options = () => ({
        host,
        arguments: { principal: 100 },
        grantedPermissions: ['storage:instance'],
    });

    it('user gets a tool launch plan with validated parameters and no implicit conversation', () => {
        expect(prepareMiniappLaunch(installed(), action, options())).toEqual({
            status: 'ready',
            target: action,
            entry: 'tool.html',
            instancePolicy: 'reuse',
            parameters: { principal: 100, termMonths: 12, currency: 'CNY' },
            fixedKeys: [],
        });
    });

    it('user cannot launch a disabled application from an old search result', () => {
        expect(() =>
            prepareMiniappLaunch({ ...installed(), enabled: false }, action, options())
        ).toThrowError(expect.objectContaining({ code: 'APP_UNAVAILABLE' }));
    });

    it('user gets a stale result error instead of silently starting an updated revision', () => {
        expect(() =>
            prepareMiniappLaunch({ ...installed(), revisionId: nextRevision }, action, options())
        ).toThrowError(expect.objectContaining({ code: 'STALE_RESULT' }));
    });

    it('user cannot substitute another app or entry behind a valid contribution', () => {
        for (const changed of [
            { appId: 'other' },
            { entryId: 'other' },
            { contributionId: 'other' },
        ]) {
            expect(() =>
                prepareMiniappLaunch(installed(), { ...action, ...changed }, options())
            ).toThrowError();
        }
    });

    it('user gets a separate permission outcome even when all required services are available', () => {
        expect(
            prepareMiniappLaunch(installed(), action, { ...options(), grantedPermissions: [] })
        ).toEqual({
            status: 'requires-permissions',
            permissions: ['storage:instance'],
        });
    });

    it('user cannot change fixed bindings through activation arguments', () => {
        expect(() =>
            prepareMiniappLaunch(installed(), action, {
                ...options(),
                arguments: { principal: 100, currency: 'CNY' },
                fixedBindings: { currency: 'CNY' },
            })
        ).toThrowError(expect.objectContaining({ code: 'FIXED_PARAM' }));
    });

    it('user gets a target request when a conversation app has no explicit conversation', () => {
        const source = loanManifest();
        source.contributes.search[0]!.mode = 'conversation_app';
        const app = { ...installed(), manifest: parseMiniappManifest(source, packageFiles) };
        const target = { ...action, mode: 'conversation_app' as const };
        expect(prepareMiniappLaunch(app, target, options())).toEqual({
            status: 'requires-conversation',
        });
        expect(prepareMiniappLaunch(app, target, { ...options(), conversationId: 42 })).toEqual(
            expect.objectContaining({
                status: 'ready',
                conversationId: 42,
                instancePolicy: 'per_invocation',
            })
        );
    });

    it('user cannot turn a tool contribution into a conversation by changing its action mode', () => {
        expect(() =>
            prepareMiniappLaunch(installed(), { ...action, mode: 'conversation_app' }, options())
        ).toThrowError(expect.objectContaining({ code: 'STALE_RESULT' }));
    });

    it('user cannot substitute null for an object when opening a parameter-free tool', () => {
        const source = loanManifest();
        Reflect.deleteProperty(source.contributes.entries[0]!, 'parameters');
        const app = { ...installed(), manifest: parseMiniappManifest(source, packageFiles) };
        expect(() =>
            prepareMiniappLaunch(app, action, { ...options(), arguments: null })
        ).toThrowError(expect.objectContaining({ code: 'INVALID_PARAMS' }));
        expect(() =>
            prepareMiniappLaunch(app, action, { ...options(), arguments: {}, fixedBindings: null })
        ).toThrowError(expect.objectContaining({ code: 'INVALID_PARAMS' }));
    });
});
