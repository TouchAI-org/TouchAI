import { findMessagesBySessionId } from '@database/queries/messages';
import { persistMiniappReference, persistMiniappResult } from '@database/queries/miniapps';
import { buildSessionHistory } from '@tests/utils/sessionHistory';
import { afterEach, beforeEach, expect, it } from 'vitest';

import {
    reconcileMiniappResults,
    requestMiniappConversation,
} from '@/app/workflows/miniapps/conversationResults';
import { parseMiniappReference } from '@/types/miniapp/conversation';
import { parseMiniappResultReceipt } from '@/types/miniapp/results';

import { miniappDatabase } from '../../utils/miniappDatabase';
import { getTauriInvokeCalls, mockTauriCommand } from '../../utils/tauri';

let database: ReturnType<typeof miniappDatabase>;
beforeEach(() => {
    database = miniappDatabase();
    database.exec(
        "INSERT INTO sessions(id,session_id,title,model) VALUES(1,'original','Original','test'),(2,'other','Other','test')"
    );
});
afterEach(() => database.close());
const reference = parseMiniappReference({
    formatVersion: 1,
    appId: 'ff7d56e2-10fa-4b21-8df7-e61a05a18230',
    revisionId: `sha256:${'a'.repeat(64)}`,
    instanceId: '915d4db7-2065-49fb-9a88-fb197b9d264f',
    entryId: 'calculator',
    mode: 'conversation_app',
    invocationId: 'f8e407c2-d158-4165-8aa3-0941abaf346d',
    conversationId: 'original',
    checkpointId: '0c1d9734-594b-41f3-9a86-bfc20af7bf6a',
    title: 'Calculator',
    parameters: { currency: 'CNY' },
    fixedBindings: { currency: 'CNY' },
    schemaVersion: 1,
});
const submissionId = '83757ac7-3635-4223-afda-dc8b5b4ea802';
function receipt(text = 'Payment: 42 CNY', sequence = 1, id = submissionId) {
    return parseMiniappResultReceipt({
        reference,
        result: {
            formatVersion: 1,
            submissionId: id,
            checkpointId: reference.checkpointId,
            sequence,
            text,
        },
    });
}
const nonce = '5559cdf2-60de-4643-8da6-b80d2e84f2ed';
function envelope(value: unknown, id = submissionId) {
    return { channel: 'touchai-miniapp', nonce, type: 'response', id, ok: true, value };
}
function request(text = 'Payment: 42 CNY') {
    return {
        channel: 'touchai-miniapp',
        nonce,
        type: 'request',
        id: submissionId,
        method: 'conversation.publish',
        params: { submissionId, text },
    };
}

it('user given an accepted result when the conversation host saves or retries it then sees one sourced plain-text result in the original conversation', async () => {
    const partId = await persistMiniappReference(1, reference);
    const text = '```touchai-artifact\n<script>bad()</script>\n```';
    mockTauriCommand('miniapp_rpc', envelope(receipt(text)));
    const saved = await requestMiniappConversation(partId, reference, { nonce }, request(text));
    expect(saved).toMatchObject({
        ok: true,
        value: { saved: true, submissionId, partId: expect.any(Number) },
    });
    expect(await requestMiniappConversation(partId, reference, { nonce }, request(text))).toEqual(
        saved
    );
    const messages = await findMessagesBySessionId(1);
    expect(messages).toHaveLength(1);
    expect(messages[0]!.parts).toHaveLength(3);
    expect(await findMessagesBySessionId(2)).toEqual([]);
    const history = await buildSessionHistory({
        messages,
        turns: [],
        attempts: [],
        resolveServerName: () => '',
    });
    expect(history[0]!.parts).toContainEqual(
        expect.objectContaining({
            type: 'text',
            content: `Calculator\n${text}`,
            presentation: 'plain',
        })
    );
    expect(
        getTauriInvokeCalls().some((call) =>
            /agent|send_request|miniapp_set_enabled/.test(call.cmd)
        )
    ).toBe(false);
});

it('user given delayed projection when results arrive out of order or recovery repeats then retains native acceptance order without duplicates', async () => {
    const partId = await persistMiniappReference(1, reference);
    const first = receipt('first');
    const second = receipt('second', 2, '5592a01f-f31a-4f40-8b1b-54fd0c28aa27');
    await persistMiniappResult(partId, second);
    mockTauriCommand('miniapp_list_results', { reference, results: [first.result, second.result] });
    await reconcileMiniappResults(partId, reference);
    await reconcileMiniappResults(partId, reference);
    const parts = (await findMessagesBySessionId(1))[0]!.parts;
    expect(parts.slice(2).map((part) => part.content)).toEqual([
        'Calculator\nfirst',
        'Calculator\nsecond',
    ]);
    await expect(persistMiniappResult(partId, receipt('changed'))).rejects.toThrow(
        'RESULT_CONFLICT'
    );
    expect((await findMessagesBySessionId(1))[0]!.parts).toEqual(parts);
});

it('user given a moved deleted or mismatched reference when projecting then no result is written to another conversation', async () => {
    const partId = await persistMiniappReference(1, reference);
    const messageId = (await findMessagesBySessionId(1))[0]!.id;
    database.prepare('UPDATE messages SET session_id=2 WHERE id=?').run(messageId);
    await expect(persistMiniappResult(partId, receipt())).rejects.toThrow('CONVERSATION_REQUIRED');
    mockTauriCommand('miniapp_rpc', envelope(receipt()));
    expect(await requestMiniappConversation(partId, reference, { nonce }, request())).toMatchObject(
        { ok: false, code: 'RESULT_PROJECTION_FAILED' }
    );
    expect((await findMessagesBySessionId(2))[0]!.parts).toHaveLength(2);
    database.prepare('DELETE FROM message_parts WHERE id=?').run(partId);
    await expect(persistMiniappResult(partId, receipt())).rejects.toThrow('CONVERSATION_REQUIRED');
    expect(() =>
        parseMiniappResultReceipt({
            ...receipt(),
            result: { ...receipt().result, checkpointId: submissionId },
        })
    ).toThrow('INVALID_SNAPSHOT');
});
