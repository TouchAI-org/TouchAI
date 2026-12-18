// Copyright (c) 2026. 千诚. Licensed under GPL v3

export const HOST_NAME = 'com.touchai.knowledge';
export const PROTOCOL_VERSION = 1;
export const MAX_BODY_CHARS = 200_000;

export class CaptureError extends Error {
    constructor(code) {
        super(code);
        this.name = 'CaptureError';
        this.code = code;
    }
}

export function createRequestId() {
    return crypto.randomUUID();
}

/**
 * One browser-to-desktop envelope. The id only correlates this request; it is not a
 * retry key and must not be reused after the response is lost.
 */
export function createCaptureEnvelope(payload, id = createRequestId()) {
    assertRequestId(id);
    assertCapturePayload(payload);
    return { v: PROTOCOL_VERSION, id, method: 'capture', payload };
}

/** A read-only Native Messaging handshake that writes no knowledge item. */
export function createStatusEnvelope(id = createRequestId()) {
    assertRequestId(id);
    return { v: PROTOCOL_VERSION, id, method: 'status' };
}

function assertRequestId(id) {
    if (!id || typeof id !== 'string' || id.length > 128) throw new CaptureError('invalid-id');
}

export function assertCapturePayload(payload) {
    if (!payload || typeof payload !== 'object') throw new CaptureError('invalid-payload');
    for (const field of ['site_instance', 'object_key', 'target_key', 'title', 'open_url']) {
        if (typeof payload[field] !== 'string' || !payload[field].trim()) {
            throw new CaptureError(`invalid-${field}`);
        }
    }
    if (!['pointer', 'excerpt', 'full'].includes(payload.coverage)) {
        throw new CaptureError('invalid-coverage');
    }
    if (!['exact', 'parent'].includes(payload.open_precision)) {
        throw new CaptureError('invalid-open-precision');
    }
    if (payload.body != null && String(payload.body).length > MAX_BODY_CHARS) {
        throw new CaptureError('body-too-large');
    }
}

export function responseCode(response) {
    if (!response || typeof response !== 'object') return 'invalid-response';
    if (response.ok === true) return response.alreadySaved === true ? 'already-saved' : null;
    return typeof response.error === 'string' && response.error ? response.error : 'capture-failed';
}

export function feedbackFor(code) {
    switch (code) {
        case null:
            return { tone: 'ok', text: '已保存' };
        case 'bridge-unavailable':
        case 'bridge-config-missing':
            return { tone: 'warn', text: 'TouchAI 未运行' };
        case 'pairing-rejected':
            return { tone: 'warn', text: '未配对' };
        case 'bridge-timeout':
            return { tone: 'warn', text: '未获确认' };
        case 'already-saved':
            return { tone: 'ok', text: '已在知识库' };
        case 'unsupported-page':
            return { tone: 'warn', text: '此页面不支持保存' };
        case 'unsupported-selection':
            return { tone: 'warn', text: '这段内容不能这样保存' };
        case 'no-reply-target':
            return { tone: 'warn', text: '请在回复上重新右键' };
        case 'target-stale':
            return { tone: 'warn', text: '这条回复已经变了，请重新右键' };
        case 'reply-has-selection':
            return { tone: 'warn', text: '请先取消选中，再右键这条回复' };
        case 'unsupported-frame':
            return { tone: 'warn', text: '请在这个页面本身右键这条回复' };
        case 'not-authorized':
            return { tone: 'warn', text: '请先在设置里授权这个站点，再重新右键' };
        case 'body-too-large':
            return { tone: 'warn', text: '这条回复太长，未保存' };
        case 'missing-title':
        case 'missing-body':
            return { tone: 'warn', text: '没有可保存的正文' };
        case 'unsupported-envelope':
        case 'invalid-message':
            return { tone: 'warn', text: '版本不匹配' };
        default:
            return { tone: 'warn', text: '未保存' };
    }
}
