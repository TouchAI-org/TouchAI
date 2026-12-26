import { parseMiniappManifest } from '@/modules/miniapps/manifest';

export function loanManifest() {
    return {
        manifestVersion: 1,
        id: 'local.loan-planner',
        name: 'Loan planner',
        version: '1.0.0',
        hostApi: '^1.0.0',
        runtime: { kind: 'html' },
        requires: { 'storage.instance': '^1.0.0' },
        optional: { 'theme.tokens': '^1.0.0' },
        permissions: ['storage:instance'],
        data: { schemaVersion: 1 },
        contributes: {
            entries: [
                {
                    id: 'planner',
                    title: 'Loan planner',
                    defaultMode: 'standalone_tool',
                    modes: {
                        desktop_widget: {
                            entry: 'widget.html',
                            sizePresets: ['square-small', 'square-medium'],
                            instancePolicy: 'reuse',
                        },
                        standalone_tool: { entry: 'tool.html', instancePolicy: 'reuse' },
                        conversation_app: {
                            entry: 'conversation.html',
                            instancePolicy: 'per_invocation',
                        },
                    },
                    parameters: {
                        schema: {
                            $schema: 'https://json-schema.org/draft/2020-12/schema',
                            type: 'object',
                            additionalProperties: false,
                            properties: {
                                principal: { type: 'number', exclusiveMinimum: 0 },
                                termMonths: { type: 'integer', minimum: 1, maximum: 600 },
                                currency: { type: 'string', enum: ['CNY', 'USD'] },
                            },
                            required: ['principal', 'termMonths', 'currency'],
                        },
                        defaults: { termMonths: 12, currency: 'CNY' },
                    },
                },
            ],
            search: [
                {
                    id: 'open-planner',
                    entryId: 'planner',
                    mode: 'standalone_tool',
                    keywords: ['loan', 'mortgage', '还款'],
                    accepts: ['text'],
                },
            ],
        },
    };
}

export const packageFiles = ['widget.html', 'tool.html', 'conversation.html', 'assets/app.js'];
export const host = { apiVersion: '1.0.0', services: { 'storage.instance': '1.0.0' } };
export const revision = `sha256:${'a'.repeat(64)}`;
export function instanceFixture() {
    return {
        instance: {
            formatVersion: 1,
            generation: 1,
            instanceId: '5592a01f-f31a-4f40-8b1b-54fd0c28aa27',
            appId: installationFixture().record.appId,
            revisionId: revision,
            entryId: 'planner',
            mode: 'standalone_tool',
            parameters: { principal: 100, currency: 'CNY', termMonths: 12 },
            fixedBindings: {},
            conversationId: null,
            invocationId: null,
            schemaVersion: 1,
            restore: false,
        },
        preferences: {
            formatVersion: 1,
            generation: 0,
            paused: false,
            pinned: false,
            restore: false,
            placement: null,
        },
        running: true,
    } as const;
}
export const nextRevision = `sha256:${'b'.repeat(64)}`;
export const action = {
    kind: 'miniapp.launch' as const,
    appId: 'app-loan',
    revisionId: revision,
    contributionId: 'open-planner',
    entryId: 'planner',
    mode: 'standalone_tool' as const,
};

export function installationFixture(digest = revision, generation = 1) {
    const appId = 'c5801587-a99a-4ef4-a671-7d590b2dfc8b';
    const manifest = loanManifest();
    manifest.requires = {} as typeof manifest.requires;
    return {
        record: {
            formatVersion: 1 as const,
            appId,
            generation,
            displayName: manifest.name,
            enabled: false as const,
            archived: false,
            activeRevision: digest,
            grants: { revision: digest, permissions: [] as never[] },
            retainedGrants: [] as { revision: string; permissions: never[] }[],
        },
        package: {
            packagePath: `${appId}/revisions/${digest.slice(7)}`,
            digest,
            manifest: parseMiniappManifest(manifest, packageFiles),
            files: packageFiles,
            totalBytes: 1250,
        },
        revisions: [{ digest, version: manifest.version }],
    };
}
