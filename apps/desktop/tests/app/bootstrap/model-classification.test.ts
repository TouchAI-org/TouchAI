import { mockWindows } from '@tauri-apps/api/mocks';
import { createAgentWindowFixture, network } from '@tests/utils/agentWindow';
import { afterEach, describe, expect, it } from 'vitest';

import { initializeAgentWindow } from '@/app/bootstrap/agent';
import { purposeModels } from '@/modules/models/purposes';

const windows: ReturnType<typeof initializeAgentWindow>[] = [];
afterEach(async () => {
    for (const host of windows.splice(0).reverse()) await host.dispose();
});

describe('given a custom gateway discovered through the main-owned model service', () => {
    it('user receives cached model classification in settings without converting it into endpoint support', async () => {
        const fixture = createAgentWindowFixture();
        windows.push(fixture.window);
        await fixture.window.ready;
        network.replies.push(
            Response.json({
                openai: {
                    models: {
                        'text-embedding-3-small': {
                            id: 'text-embedding-3-small',
                            name: 'Embedding',
                            type: 'embedding',
                        },
                    },
                },
            })
        );
        await fixture.window.metadata.refresh({ force: true });
        mockWindows('settings');
        const settings = initializeAgentWindow();
        windows.push(settings);
        network.replies.push(
            Response.json({ data: [{ id: 'unknown' }, { id: 'text-embedding-3-small' }] })
        );
        const models = await settings.models.listModels(1, { includeNonLanguage: true });
        expect(models[1]).toMatchObject({ id: 'text-embedding-3-small', catalogType: 'embedding' });
        expect(models[1]?.capabilities?.operations).toBeUndefined();
        expect(purposeModels(models, 'embedding')[0]?.id).toBe('text-embedding-3-small');
        expect(network.discovery.map(({ url }) => url)).toEqual([
            'https://models.dev/api.json',
            'https://fixture.invalid/v1/models',
        ]);
    });

    it('user keeps official endpoint operation declarations when catalog types disagree across windows', async () => {
        const fixture = createAgentWindowFixture();
        windows.push(fixture.window);
        await fixture.window.ready;
        fixture.database.exec(
            "UPDATE providers SET driver='openai', api_endpoint='https://api.openai.com/v1' WHERE id=1"
        );
        network.replies.push(
            Response.json({
                vendor: {
                    models: {
                        'text-embedding-3-small': {
                            id: 'text-embedding-3-small',
                            name: 'Conflicting catalog',
                            type: 'image',
                        },
                    },
                },
            })
        );
        await fixture.window.metadata.refresh({ force: true });
        mockWindows('settings');
        const settings = initializeAgentWindow();
        windows.push(settings);
        network.replies.push(Response.json({ data: [{ id: 'text-embedding-3-small' }] }));
        const models = await settings.models.listModels(1, { includeNonLanguage: true });
        expect(models[0]).toMatchObject({
            catalogType: 'image',
            capabilities: { operations: { embedding: {} } },
        });
        expect(purposeModels(models, 'image')).toEqual([]);
        expect(purposeModels(models, 'embedding')).toEqual(models);
        expect(purposeModels(models, 'decision')).toEqual([]);
    });
});
