import { emit } from '@tauri-apps/api/event';
import { network } from '@tests/utils/agentWindow';
import { deferred, installProductAnalytics } from '@tests/utils/productAnalytics';
import {
    chooseSettingsOption,
    createSettingsPanelFixture,
    openSettingsSelect,
} from '@tests/utils/settingsPanel';
import { createTestWindowPresentation } from '@tests/utils/windowPresentation';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { beforeEach as beforePresentation } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'vue-sonner';

import { getProviderDriverDefinition } from '@/app/api/models/catalog';
import { AppEvent } from '@/app/api/settings/events';
import { setLocale, t } from '@/i18n';
import AiServicesSection from '@/views/SettingsView/components/AiServices/index.vue';

let fixture: Awaited<ReturnType<typeof createSettingsPanelFixture>>;
const wrappers: ReturnType<typeof mount>[] = [];
let discoveryModels: object[];
let metadataResponse: ReturnType<typeof deferred<Response>> | undefined;
let rejectActivation = false;
let rejectDefault = false;
const originalScroll = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');

beforeEach(async () => {
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    );
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
        configurable: true,
        value: vi.fn(),
    });
    toast.dismiss();
    rejectActivation = false;
    rejectDefault = false;
    metadataResponse = undefined;
    fixture = await createSettingsPanelFixture({
        query: {
            beforeQuery: ({ sql }) => {
                if (rejectActivation && sql.startsWith('update "providers"'))
                    throw new Error('private activation failure');
                if (
                    rejectDefault &&
                    sql.startsWith('update "models"') &&
                    sql.includes('"is_default"')
                )
                    throw new Error('private default failure');
            },
        },
    });
    fixture.database
        .prepare('INSERT INTO statistics (key, value) VALUES (?, ?)')
        .run('model_metadata_last_checked_at', new Date().toISOString());
    installProductAnalytics();
    discoveryModels = [{ id: 'gpt-5-mini' }];
    network.respondToDiscovery = async () =>
        network.discovery.at(-1)?.url.includes('models.dev')
            ? metadataResponse
                ? metadataResponse.promise
                : new Response(null, { status: 304 })
            : Response.json({ data: discoveryModels });
    setLocale('zh-CN');
});
afterEach(async () => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
    await fixture?.dispose();
    vi.useRealTimers();
    toast.dismiss();
    // Sonner removes a dismissed toast after its exit motion and schedules one final frame.
    await vi.waitFor(() => expect(document.querySelector('[data-sonner-toast]')).toBeNull());
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    vi.unstubAllGlobals();
    if (originalScroll) Object.defineProperty(Element.prototype, 'scrollIntoView', originalScroll);
    else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

async function panel() {
    const wrapper = mount(AiServicesSection, fixture.viewOptions);
    wrappers.push(wrapper);
    await flushPromises();
    return wrapper;
}
async function selection(enabled = 1) {
    fixture.database.prepare('UPDATE providers SET enabled = ? WHERE id = 1').run(enabled);
    fixture.database.exec(
        `INSERT INTO models (id, provider_id, name, model_id) VALUES (2, 1, 'Other model', 'other-model');`
    );
    return panel();
}
function nextDefault(wrapper: ReturnType<typeof mount>) {
    const button = wrapper
        .findAll('button')
        .find((candidate) => candidate.text() === t('settings.ai.setDefaultAction'));
    if (!button) throw new Error(`Missing control: ${t('settings.ai.setDefaultAction')}`);
    return button;
}
function defaultId() {
    return fixture.database.prepare('SELECT id FROM models WHERE is_default = 1').get()?.id;
}
function providerEnabled() {
    return fixture.database.prepare('SELECT enabled FROM providers WHERE id = 1').get()?.enabled;
}
function defaultBadge(wrapper: ReturnType<typeof mount>) {
    return wrapper.get('[data-testid="default-model-badge"]').element.parentElement?.parentElement
        ?.textContent;
}
async function createProvider(wrapper: ReturnType<typeof mount>) {
    await wrapper.get('[data-testid="settings-add-custom-provider-button"]').trigger('click');
    await vi.dynamicImportSettled();
    await flushPromises();
    const dialog = new DOMWrapper(document.querySelector('[role="dialog"]')!);
    const fields = dialog.findAll('input[type="text"]');
    await fields[0]!.setValue('New Gateway');
    await fields[1]!.setValue('https://new.invalid/v1');
    await dialog
        .findAll('button')
        .find((button) => button.text() === t('common.create'))!
        .trigger('click');
    await flushPromises();
}

describe('given the real AI settings panel connected to production main', () => {
    it('user has no default when guided from a conversation then sees the first available provider and can set its first listed model as default', async () => {
        fixture.database.exec(`UPDATE models SET is_default = 0;
            UPDATE providers SET enabled = 0 WHERE id = 1;
            INSERT INTO providers (id, name, driver, api_endpoint, api_key, enabled, logo)
            VALUES (2, 'Available Gateway', 'openai-compatible', 'https://other.invalid/v1', '', 1, 'openai');
            INSERT INTO models (id, provider_id, name, model_id) VALUES
            (2, 2, 'Zeta', 'zeta'), (3, 2, 'Alpha', 'alpha');`);
        const wrapper = await panel();
        await wrapper.get('[data-testid="settings-ai-services-panel"] input').setValue('Fixture');
        await wrapper.setProps({ modelSetupRequest: { id: 1, target: 'default-model' } });
        await flushPromises();
        expect(wrapper.get('[data-testid="settings-provider-header"]').text()).toContain(
            'Available Gateway'
        );
        expect(
            wrapper.get('[data-testid="settings-ai-services-panel"] input').element
        ).toHaveProperty('value', '');
        const action = nextDefault(wrapper);
        expect(action.element).toBe(document.activeElement);
        expect(action.element.closest('.settings-card')?.textContent).toContain('Alpha');
        expect(defaultId()).toBeUndefined();
        await action.trigger('click');
        await flushPromises();
        expect(defaultId()).toBe(3);
    });

    it('user has filtered and collapsed models when requesting the guide again then can reach the first model', async () => {
        fixture.database.exec('UPDATE models SET is_default = 0');
        const wrapper = await panel();
        await wrapper.get('.model-group button[aria-expanded]').trigger('click');
        await wrapper.get('[data-settings-search-target="models"] input').setValue('nothing');
        await wrapper.setProps({ modelSetupRequest: { id: 1, target: 'default-model' } });
        await flushPromises();
        expect(wrapper.get('.model-group button[aria-expanded]').attributes('aria-expanded')).toBe(
            'true'
        );
        expect(nextDefault(wrapper).element).toBe(document.activeElement);
    });

    it('user given several providers when filtering names then sees matching rows and keeps the current configuration', async () => {
        fixture.database.exec(
            `INSERT INTO providers (id, name, driver, api_endpoint, api_key, logo)
             VALUES (2, 'Other Gateway', 'openai-compatible', 'https://other.invalid/v1', '', 'openai')`
        );
        const wrapper = await panel();
        const sidebar = wrapper.get('[data-testid="settings-ai-services-panel"]');
        const search = sidebar.get('input');
        await search.setValue('  GATEway  ');
        expect(sidebar.findAll('.provider-card')).toHaveLength(1);
        expect(sidebar.get('.provider-card').text()).toContain('Other Gateway');
        expect(wrapper.get('[data-testid="settings-provider-header"]').text()).toContain('Fixture');
        await search.setValue('no such provider');
        expect(sidebar.findAll('.provider-card')).toHaveLength(0);
        expect(sidebar.text()).toContain('未找到匹配的服务商');
        await search.setValue('');
        expect(sidebar.findAll('.provider-card')).toHaveLength(2);
    });

    it('user given cached model information when refreshing from the provider toolbar then updates metadata and retains the provider models', async () => {
        const wrapper = await panel();
        const sidebar = wrapper.get('[data-testid="settings-ai-services-panel"]');
        const refresh = sidebar.get('[data-settings-search-target="model-database"]');
        metadataResponse = deferred<Response>();
        await refresh.trigger('click');
        await flushPromises();
        expect(refresh.attributes('aria-busy')).toBe('true');
        expect(refresh.element).toHaveProperty('disabled', true);
        expect(network.discovery.at(-1)?.url).toBe('https://models.dev/api.json');
        expect(network.discovery.some(({ url }) => url.includes('fixture.invalid'))).toBe(false);
        expect(defaultBadge(wrapper)).toContain('Fixture');
        metadataResponse.resolve(new Response(null, { status: 304 }));
        await flushPromises();
        expect(refresh.attributes('aria-busy')).toBe('false');
        expect(refresh.element).toHaveProperty('disabled', false);
        expect(document.body.textContent).toContain(
            t('settings.dataManagement.modelDatabaseAlreadyUpToDate')
        );
        expect(wrapper.findAll('[data-settings-search-target="model-database"]')).toHaveLength(1);
        expect(wrapper.find('section[data-settings-search-target="model-database"]').exists()).toBe(
            false
        );
    });

    it('user given an unavailable model catalog when refreshing then sees the failure and can retry without losing models', async () => {
        const wrapper = await panel();
        const refresh = wrapper.get('[data-settings-search-target="model-database"]');
        metadataResponse = deferred<Response>();
        await refresh.trigger('click');
        await flushPromises();
        metadataResponse.resolve(new Response(null, { status: 503 }));
        await flushPromises();
        expect(document.body.textContent).toContain(
            t('settings.dataManagement.updateModelDatabaseFailed')
        );
        expect(refresh.element).toHaveProperty('disabled', false);
        expect(refresh.attributes('aria-busy')).toBe('false');
        expect(defaultBadge(wrapper)).toContain('Fixture');
    });
    it.each([
        ['en-US', 'Decision (simulated)'],
        ['zh-CN', '决策（模拟）'],
    ] as const)(
        'user chooses explicitly labeled simulated decisions in %s and saves a language model independently',
        async (locale, label) => {
            await fixture.preferences.updateLanguage(locale);
            const wrapper = await panel();
            const purpose = () => wrapper.get(`[aria-label="${t('modelPurpose.purpose')}"]`);
            await chooseSettingsOption(purpose(), label);
            await chooseSettingsOption(
                wrapper.get(`[aria-label="${t('modelPurpose.provider')}"]`),
                'Fixture'
            );
            await wrapper
                .get(`[aria-label="${t('modelPurpose.modelId')}"]`)
                .setValue('chat-decision');
            await wrapper.get('[data-testid="save-purpose"]').trigger('click');
            await vi.waitFor(() =>
                expect(fixture.saved('model.purpose.decision-emulated')).toContain('chat-decision')
            );
            await chooseSettingsOption(purpose(), t('modelPurpose.decision'));
            expect(
                wrapper.get<HTMLInputElement>(`[aria-label="${t('modelPurpose.modelId')}"]`).element
                    .value
            ).toBe('');
            expect(fixture.saved('model.purpose.decision')).toBeFalsy();
            await chooseSettingsOption(purpose(), label);
            expect(
                wrapper.get<HTMLInputElement>(`[aria-label="${t('modelPurpose.modelId')}"]`).element
                    .value
            ).toBe('chat-decision');
            expect(defaultId()).toBe(1);
        }
    );

    it('user can bind and reopen a remote embedding model and clear it independently of chat', async () => {
        setLocale('en-US');
        const wrapper = await panel();
        const purpose = () => wrapper.get('[aria-label="Model purpose"]');
        await chooseSettingsOption(purpose(), 'Embedding');
        await chooseSettingsOption(wrapper.get('[aria-label="Provider"]'), 'Fixture');
        await wrapper.get('[aria-label="Model ID"]').setValue('edge-embed-v2');
        await wrapper.get('[data-testid="save-purpose"]').trigger('click');
        await vi.waitFor(() =>
            expect(fixture.saved('model.purpose.embedding')).toContain('edge-embed-v2')
        );
        await chooseSettingsOption(purpose(), 'Decision');
        await chooseSettingsOption(purpose(), 'Embedding');
        expect(wrapper.get<HTMLInputElement>('[aria-label="Model ID"]').element.value).toBe(
            'edge-embed-v2'
        );
        expect(defaultId()).toBe(1);
        await wrapper.get('[data-testid="clear-purpose"]').trigger('click');
        await vi.waitFor(() => expect(fixture.saved('model.purpose.embedding')).toBe(''));
    });

    it('user sees only compatible providers and can discover a decision model without making it the chat default', async () => {
        fixture.database.exec(
            "INSERT INTO providers (id,name,driver,api_endpoint,logo,enabled) VALUES (7,'Jev service','typesafe','https://decision.invalid','',1)"
        );
        setLocale('en-US');
        const wrapper = await panel();
        const providers = await openSettingsSelect(wrapper.get('[aria-label="Provider"]'));
        expect(providers.map((option) => option.text())).toEqual(['Jev service']);
        providers[0]!.element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        await flushPromises();
        network.respondToDiscovery = async () =>
            Response.json({ models: [{ name: 'jev-1.14.0' }] });
        await wrapper.get('[data-testid="discover-purpose"]').trigger('click');
        await flushPromises();
        await chooseSettingsOption(wrapper.get('[aria-label="Discovered models"]'), 'jev-1.14.0');
        await wrapper.get('[data-testid="save-purpose"]').trigger('click');
        await vi.waitFor(() =>
            expect(fixture.saved('model.purpose.decision')).toContain('jev-1.14.0')
        );
        expect(defaultId()).toBe(1);
        expect(
            fixture.database.prepare('SELECT COUNT(*) AS n FROM models WHERE provider_id = 7').get()
                ?.n
        ).toBe(0);
    });

    it('user switching purposes during discovery keeps the new selection and can enter an ID after discovery fails', async () => {
        setLocale('en-US');
        const wrapper = await panel();
        const purpose = wrapper.get('[aria-label="Model purpose"]');
        await chooseSettingsOption(purpose, 'Embedding');
        await chooseSettingsOption(wrapper.get('[aria-label="Provider"]'), 'Fixture');
        const pending = deferred<Response>();
        network.respondToDiscovery = () => pending.promise;
        await wrapper.get('[data-testid="discover-purpose"]').trigger('click');
        await vi.waitFor(() => expect(network.discovery.at(-1)?.url).toContain('fixture.invalid'));
        await chooseSettingsOption(purpose, 'Image generation');
        pending.resolve(Response.json({ data: [{ id: 'previous-embedding' }] }));
        await flushPromises();
        expect(wrapper.find('[aria-label="Discovered models"]').exists()).toBe(false);
        await chooseSettingsOption(wrapper.get('[aria-label="Provider"]'), 'Fixture');
        network.respondToDiscovery = async () => new Response(null, { status: 403 });
        await wrapper.get('[data-testid="discover-purpose"]').trigger('click');
        await vi.waitFor(() => expect(wrapper.text()).toContain('Discovery failed'));
        await wrapper.get('[aria-label="Model ID"]').setValue('canvas-v1');
        await wrapper.get('[aria-label="Model ID"]').trigger('keydown.enter');
        await vi.waitFor(() => expect(fixture.saved('model.purpose.image')).toContain('canvas-v1'));
        expect(fixture.saved('model.purpose.embedding')).toBeFalsy();
    });

    it('user sees a changed endpoint and can bind the same model ID to the new destination', async () => {
        setLocale('en-US');
        const wrapper = await panel();
        await chooseSettingsOption(wrapper.get('[aria-label="Model purpose"]'), 'Embedding');
        await chooseSettingsOption(wrapper.get('[aria-label="Provider"]'), 'Fixture');
        await wrapper.get('[aria-label="Model ID"]').setValue('edge-embed');
        await wrapper.get('[data-testid="save-purpose"]').trigger('click');
        await vi.waitFor(() =>
            expect(fixture.saved('model.purpose.embedding')).toContain('edge-embed')
        );
        const previous = fixture.saved('model.purpose.embedding');
        await wrapper
            .get('[data-settings-search-target="provider-endpoint"] input')
            .setValue('https://new.invalid/v1');
        await vi.waitFor(() => expect(wrapper.text()).toContain(t('modelPurpose.changed')), {
            timeout: 3000,
        });
        expect(fixture.saved('model.purpose.embedding')).toBe(previous);
        await wrapper.get('[data-testid="save-purpose"]').trigger('click');
        await vi.waitFor(() => expect(wrapper.text()).not.toContain(t('modelPurpose.changed')));
        expect(fixture.saved('model.purpose.embedding')).toContain('edge-embed');
        expect(fixture.saved('model.purpose.embedding')).not.toBe(previous);
    });

    it('user given a builtin provider when opening settings then sees its name without custom edit controls', async () => {
        fixture.database.exec(
            "UPDATE providers SET name = '火山引擎', is_builtin = 1 WHERE id = 1"
        );
        const wrapper = await panel();
        expect(wrapper.text()).toContain('火山引擎');
        expect(wrapper.find('[data-testid="settings-provider-driver-badge"]').exists()).toBe(false);
        expect(wrapper.find('[data-testid="settings-provider-edit-button"]').exists()).toBe(false);
    });

    it('user given a custom provider when opening settings then sees edit controls and actual driver metadata', async () => {
        const wrapper = await panel();
        expect(wrapper.find('[data-testid="settings-provider-edit-button"]').exists()).toBe(true);
        expect(wrapper.get('[data-testid="settings-provider-driver-badge"]').text()).toBe(
            getProviderDriverDefinition('openai-compatible').label
        );
        expect(wrapper.text()).toContain('Fixture');
    });

    it('user given a saved profile when editing its endpoint then saves through main and silently refreshes its models', async () => {
        const wrapper = await panel();
        vi.useFakeTimers();
        const endpoint = wrapper.get('[data-settings-search-target="provider-endpoint"] input');
        await endpoint.setValue('https://edited.invalid/v1');
        expect(
            fixture.database.prepare('SELECT api_endpoint FROM providers').get()?.api_endpoint
        ).toBe('https://fixture.invalid/v1');
        await vi.advanceTimersByTimeAsync(800);
        await flushPromises();
        expect(
            fixture.database.prepare('SELECT api_endpoint FROM providers').get()?.api_endpoint
        ).toBe('https://edited.invalid/v1');
        expect(network.discovery.at(-1)?.url).toBe('https://edited.invalid/v1/models');
        expect(endpoint.element).toHaveProperty('value', 'https://edited.invalid/v1');
        expect(document.body.textContent).not.toContain(
            t('settings.ai.refreshModelsSucceeded', { count: 1 })
        );
    });

    it('user given an empty provider list when creating a provider then sees its fetched models without a success toast', async () => {
        fixture.database.exec('DELETE FROM providers');
        const wrapper = await panel();
        await createProvider(wrapper);
        expect(fixture.database.prepare('SELECT name, api_endpoint FROM providers').get()).toEqual({
            name: 'New Gateway',
            api_endpoint: 'https://new.invalid/v1',
        });
        expect(wrapper.text()).toContain('gpt-5-mini');
        expect(document.body.textContent).not.toContain(
            t('settings.ai.refreshModelsSucceeded', { count: 1 })
        );
    });

    it('user given discovered model capabilities when refreshing then saves upstream metadata through its owner', async () => {
        const wrapper = await panel();
        discoveryModels = [
            {
                id: 'group/auto-gpt-5-6-sol',
                context_window: 400_000,
                max_output_tokens: 128_000,
                reasoning: true,
            },
            { id: 'qianai/plain-model' },
        ];
        await wrapper
            .get(`button[aria-label="${t('settings.ai.refreshModelsTitle')}"]`)
            .trigger('click');
        await flushPromises();
        const saved = fixture.database
            .prepare(
                'SELECT context_limit, output_limit, reasoning, upstream_metadata FROM models WHERE model_id = ?'
            )
            .get('group/auto-gpt-5-6-sol');
        expect(saved).toMatchObject({
            context_limit: 400_000,
            output_limit: 128_000,
            reasoning: 1,
        });
        expect(JSON.parse(saved?.upstream_metadata as string)).toMatchObject({
            context_limit: 400_000,
            output_limit: 128_000,
            reasoning: 1,
        });
        expect(wrapper.text()).toContain('qianai/plain-model');
    });

    it('user given two enabled models when choosing a default then sees the committed default without replacing the list', async () => {
        const wrapper = await selection();
        const list = wrapper.get('.model-group').element.parentElement;
        await nextDefault(wrapper).trigger('click');
        await flushPromises();
        expect(defaultId()).toBe(2);
        expect(defaultBadge(wrapper)).toContain('Other model');
        expect(wrapper.get('.model-group').element.parentElement).toBe(list);
        expect(document.body.textContent).toContain(t('settings.ai.setSucceeded'));
    });

    it('user given a disabled provider when choosing its model then sees the provider enabled and its new default', async () => {
        const wrapper = await selection(0);
        await nextDefault(wrapper).trigger('click');
        await flushPromises();
        expect(providerEnabled()).toBe(1);
        expect(defaultId()).toBe(2);
        expect(wrapper.get('.provider-card [role="switch"]').attributes('aria-checked')).toBe(
            'true'
        );
        expect(defaultBadge(wrapper)).toContain('Other model');
    });

    it('user given a filtered model list when its own update notification returns then retains the input and scroll position', async () => {
        const wrapper = await selection();
        const filter = wrapper.get('[data-settings-search-target="models"] input[type="text"]');
        await filter.setValue('model');
        const scroll = wrapper.get<HTMLElement>('.settings-scrollbar');
        scroll.element.scrollTop = 320;
        await nextDefault(wrapper).trigger('click');
        await flushPromises();
        expect(filter.element).toHaveProperty('value', 'model');
        expect(scroll.element.scrollTop).toBe(320);
        expect(defaultId()).toBe(2);
    });

    it('user given a pending remote metadata request when opening settings then can already use saved local models', async () => {
        fixture.database.exec(
            "DELETE FROM statistics WHERE key = 'model_metadata_last_checked_at'"
        );
        metadataResponse = deferred<Response>();
        const wrapper = await selection();
        expect(nextDefault(wrapper).isVisible()).toBe(true);
        expect(defaultBadge(wrapper)).toContain('Fixture');
        metadataResponse.resolve(new Response(null, { status: 304 }));
        await flushPromises();
    });

    it('user given another settings instance when it announces a changed default then sees that committed model', async () => {
        const wrapper = await selection();
        await fixture.client.modelAdministration!.setDefaultModel({ modelId: 2 });
        await emit(AppEvent.AI_MODELS_UPDATED, {
            sourceId: 'another-settings-instance',
            updatedAt: Date.now(),
        });
        await flushPromises();
        expect(defaultBadge(wrapper)).toContain('Other model');
    });

    it('user given a failed provider activation when choosing a default then retains the old default and disabled state', async () => {
        const wrapper = await selection(0);
        rejectActivation = true;
        await nextDefault(wrapper).trigger('click');
        await flushPromises();
        expect(defaultId()).toBe(1);
        expect(providerEnabled()).toBe(0);
        expect(defaultBadge(wrapper)).toContain('Fixture');
        expect(document.body.textContent).toContain(t('settings.ai.setFailed'));
        expect(document.body.textContent).not.toContain('private activation failure');
    });

    it('user given a refused default transaction when choosing another enabled model then retains the saved default', async () => {
        const wrapper = await selection();
        rejectDefault = true;
        await nextDefault(wrapper).trigger('click');
        await flushPromises();
        expect(defaultId()).toBe(1);
        expect(defaultBadge(wrapper)).toContain('Fixture');
        expect(document.body.textContent).toContain(t('settings.ai.setFailed'));
        expect(document.body.textContent).not.toContain('private default failure');
    });

    it('user given activation succeeded but the default failed when choosing again then sees the persisted enabled provider and old default', async () => {
        const wrapper = await selection(0);
        rejectDefault = true;
        await nextDefault(wrapper).trigger('click');
        await flushPromises();
        expect(providerEnabled()).toBe(1);
        expect(defaultId()).toBe(1);
        expect(wrapper.get('.provider-card [role="switch"]').attributes('aria-checked')).toBe(
            'true'
        );
        expect(defaultBadge(wrapper)).toContain('Fixture');
        expect(document.body.textContent).toContain(t('settings.ai.setFailed'));
    });
});

beforePresentation(async () => {
    (await createTestWindowPresentation('settings')).install();
});
