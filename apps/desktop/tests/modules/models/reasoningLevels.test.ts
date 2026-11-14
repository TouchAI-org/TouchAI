import { createAgentWindowFixture } from '@tests/utils/agentWindow';
import { describe, expect, it } from 'vitest';

import snapshot from '@/modules/models/metadata/snapshot.json';

describe('given a request using OpenAI Chat with GPT-6 Sol', () => {
    it.each([false, true])('user has enabled tools %s when opening the picker then sees only sendable depths', async (hasTools) => {
        const fixture = createAgentWindowFixture();
        await fixture.window.ready;
        try {
            fixture.database.prepare('UPDATE providers SET driver = ?, config_json = ?').run(
                'openai',
                JSON.stringify({ reasoning: { format: 'openai', mode: 'passthrough' } })
            );
            const sol = snapshot.models['openai/gpt-6-sol'];
            fixture.database.prepare('UPDATE models SET model_id = ?, reasoning = 1, reasoning_options = ?').run(
                sol.id,
                JSON.stringify(sol.reasoning_options)
            );
            if (!hasTools) fixture.database.exec('UPDATE built_in_tools SET enabled = 0');
            const levels = await fixture.window.modelReasoning!.read();
            if (hasTools) expect(levels[1]).toEqual(['off']);
            else expect(levels[1]).toContain('high');
        } finally {
            await fixture.window.dispose();
        }
    });
});
