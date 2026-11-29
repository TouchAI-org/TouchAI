import { streamingResponse } from '@tests/utils/agentWindow';
import { describe, expect, it } from 'vitest';

describe('given a model stream can outlive its cancelled request', () => {
    it('user cancels a response then late provider events leave the response closed without errors', async () => {
        const channel = streamingResponse();
        const body = channel.response.body!;

        await body.cancel('request cancelled');

        expect(() => {
            channel.delta({ role: 'assistant', content: 'Late answer' });
            channel.finish();
            channel.fail(new Error('late provider failure'));
        }).not.toThrow();
        const reader = body.getReader();
        try {
            expect(await reader.read()).toEqual({ done: true, value: undefined });
        } finally {
            reader.releaseLock();
        }
    });
});
