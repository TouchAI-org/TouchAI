import { describe, expect, it } from 'vitest';

import { parseMiniappReference, readMiniappHistoryPart } from '@/types/miniapp/conversation';

export function referenceFixture() {
    return {
        formatVersion: 1,
        appId: 'ff7d56e2-10fa-4b21-8df7-e61a05a18230',
        revisionId: `sha256:${'a'.repeat(64)}`,
        instanceId: '915d4db7-2065-49fb-9a88-fb197b9d264f',
        entryId: 'calculator',
        mode: 'conversation_app',
        invocationId: 'f8e407c2-d158-4165-8aa3-0941abaf346d',
        conversationId: 'conversation-stable-identity',
        checkpointId: '0c1d9734-594b-41f3-9a86-bfc20af7bf6a',
        title: 'Loan calculator',
        parameters: { principal: 100, currency: 'CNY' },
        fixedBindings: { currency: 'CNY' },
        schemaVersion: 1,
    };
}

describe('given a persisted conversation application', () => {
    it('user when reading history gets immutable parameters and a summary without guest execution', () => {
        const reference = referenceFixture();
        const part = readMiniappHistoryPart({
            id: 12,
            content: 'Loan calculator · CNY',
            data: JSON.stringify(reference),
        });
        expect(part).toMatchObject({
            id: 'miniapp-12',
            type: 'miniapp',
            partId: 12,
            summary: 'Loan calculator · CNY',
            reference,
        });
        expect(Object.isFrozen(part.reference?.parameters)).toBe(true);
        reference.parameters.principal = 9;
        expect(part.reference?.parameters.principal).toBe(100);
    });
    it('user when a reference is from a future version keeps readable history but cannot run it', () => {
        const part = readMiniappHistoryPart({
            id: 12,
            content: 'Saved calculation',
            data: JSON.stringify({ ...referenceFixture(), formatVersion: 99 }),
        });
        expect(part.summary).toBe('Saved calculation');
        expect(part.reference).toBeNull();
    });
    it('user when a reference is malformed gets a stable rejection without accepting code or another surface', () => {
        for (const reference of [
            { ...referenceFixture(), mode: 'standalone_tool' },
            { ...referenceFixture(), html: '<script>host()</script>' },
            { ...referenceFixture(), parameters: null },
            { ...referenceFixture(), fixedBindings: { currency: 'USD' } },
        ])
            expect(() => parseMiniappReference(reference)).toThrow('INVALID_SNAPSHOT');
        expect(readMiniappHistoryPart({ id: 4, content: 'Saved', data: '{' }).reference).toBeNull();
    });
});
