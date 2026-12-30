import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    CaptureError,
    createCaptureEnvelope,
    createStatusEnvelope,
    feedbackFor,
    responseCode,
} from '../src/protocol.js';

const payload = {
    site_instance: 'linux.do',
    object_key: 'topic:1234',
    target_key: 'post:5/whole',
    title: '如何区分主题书签和回复书签',
    coverage: 'full',
    open_url: 'https://linux.do/t/1234/5',
    open_precision: 'exact',
};

describe('user saves a page object through the extension', () => {
    it('user sends one versioned capture request with a fresh id', () => {
        const first = createCaptureEnvelope(payload);
        const second = createCaptureEnvelope(payload);

        assert.equal(first.v, 1);
        assert.equal(first.method, 'capture');
        assert.equal(first.payload.object_key, 'topic:1234');
        assert.notEqual(first.id, second.id);
    });

    it('user checks the paired native host without submitting a knowledge item', () => {
        assert.deepEqual(createStatusEnvelope('status-check'), {
            v: 1,
            id: 'status-check',
            method: 'status',
        });
        assert.throws(() => createStatusEnvelope(''), CaptureError);
    });

    it('user is refused before sending when identity or coverage is missing', () => {
        assert.throws(() => createCaptureEnvelope({ ...payload, object_key: '' }), CaptureError);
        assert.throws(
            () => createCaptureEnvelope({ ...payload, coverage: 'summary' }),
            CaptureError
        );
        assert.throws(
            () => createCaptureEnvelope({ ...payload, body: 'x'.repeat(200_001) }),
            CaptureError
        );
    });
});

describe('user reads feedback for a capture result', () => {
    it('user sees saved only when the desktop confirms the item', () => {
        assert.equal(responseCode({ ok: true, itemId: 'kb-1' }), null);
        assert.equal(feedbackFor(null).text, '已保存');
        assert.equal(
            responseCode({ ok: true, itemId: 'kb-1', alreadySaved: true }),
            'already-saved'
        );
        assert.equal(feedbackFor('already-saved').text, '已在知识库');
        assert.equal(responseCode({ ok: false, error: 'bridge-timeout' }), 'bridge-timeout');
        assert.equal(feedbackFor('bridge-timeout').text, '未获确认');
        assert.equal(feedbackFor('bridge-unavailable').text, 'TouchAI 未运行');
        assert.equal(feedbackFor('bridge-closed').text, '未保存');
    });
});
