import {
    createAgentWindowFixture,
    network,
    response,
    streamingResponse,
    waitForGenerationRequests,
} from '@tests/utils/agentWindow';
import { mountComposable } from '@tests/utils/composables';
import { describe, expect, it } from 'vitest';

import { agentApiKey } from '@/app/api/agent';
import type { PendingUserMessageInput } from '@/app/api/agent/contracts';
import { useAgent } from '@/composables/agent/useAgent';
import snapshot from '@/modules/models/metadata/snapshot.json';

describe('given a request using OpenAI Chat with GPT-6 Sol', () => {
    it.each([false, true])(
        'user has enabled tools %s when opening the picker then sees only sendable depths',
        async (hasTools) => {
            const fixture = createAgentWindowFixture();
            await fixture.window.ready;
            try {
                fixture.database
                    .prepare('UPDATE providers SET driver = ?, config_json = ?')
                    .run(
                        'openai',
                        JSON.stringify({ reasoning: { format: 'openai', mode: 'passthrough' } })
                    );
                const sol = snapshot.models['openai/gpt-6-sol'];
                fixture.database
                    .prepare('UPDATE models SET model_id = ?, reasoning = 1, reasoning_options = ?')
                    .run(sol.id, JSON.stringify(sol.reasoning_options));
                if (!hasTools) {
                    await fixture.window.capabilities.whenReady('built-in-tools');
                    fixture.database.exec('UPDATE built_in_tools SET enabled = 0');
                }
                const { levels, speedModes } = await fixture.window.modelReasoning!.read();
                expect(speedModes[1]).toEqual(['standard']);
                if (hasTools) expect(levels[1]).toEqual(['off']);
                else expect(levels[1]).toContain('high');
            } finally {
                await fixture.window.dispose();
            }
        }
    );
});

describe('given a conversation with configurable reasoning', () => {
    async function configuredFixture() {
        const fixture = createAgentWindowFixture();
        await fixture.window.ready;
        fixture.database
            .prepare('UPDATE providers SET config_json = ?')
            .run(JSON.stringify({ reasoning: { mode: 'passthrough' } }));
        fixture.database
            .prepare('UPDATE models SET reasoning = 1, reasoning_options = ?')
            .run(JSON.stringify([{ type: 'effort', values: ['low', 'high', 'max'] }]));
        return fixture;
    }

    it('user selects a lower depth when submitting then that depth reaches the provider', async () => {
        const fixture = await configuredFixture();
        const mounted = await mountComposable(
            () => useAgent(),
            (app) => app.provide(agentApiKey, fixture.window.api)
        );
        try {
            network.replies.push(response('Lower depth answer'));
            await mounted.result.sendRequest(
                'Use the selected depth',
                [],
                undefined,
                undefined,
                undefined,
                undefined,
                'low'
            );
            expect(network.requests).toHaveLength(1);
            expect(network.requests[0]).toMatchObject({ reasoning_effort: 'low' });
            expect(mounted.result.error.value).toBeNull();
            expect(mounted.result.sessionHistory.value.map((message) => message.content)).toContain(
                'Lower depth answer'
            );
        } finally {
            mounted.unmount();
            await fixture.window.dispose();
        }
    });

    it('user queues a chosen depth then later composer changes leave the queued request unchanged', async () => {
        const fixture = await configuredFixture();
        const stream = streamingResponse();
        network.replies.push(stream.response, response('Queued depth answer'));
        const started = await fixture.window.api.startTask({
            prompt: 'First request',
            reasoningLevel: 'low',
        });
        try {
            await waitForGenerationRequests(1);
            const draft: PendingUserMessageInput = {
                prompt: 'Queued request',
                reasoningLevel: 'high',
            };
            expect(
                fixture.window.api.enqueueTaskUserMessage(started.taskId, draft, 'queue')
            ).toBeTruthy();
            draft.reasoningLevel = 'low';
            stream.delta({ content: 'First depth answer' });
            stream.finish();
            await started.completion;
            await waitForGenerationRequests(2);
            expect(network.requests.map((request) => request.reasoning_effort)).toEqual([
                'low',
                'high',
            ]);
        } finally {
            stream.finish();
            await fixture.window.dispose();
        }
    });
});
