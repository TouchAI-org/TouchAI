import { emit } from '@tauri-apps/api/event';
import { createAgentWindowFixture } from '@tests/utils/agentWindow';
import { createTestWindowPresentation } from '@tests/utils/windowPresentation';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AppEvent } from '@/app/api/settings/events';
import { setLocale } from '@/i18n';
import ModelSetupCard from '@/views/SearchView/components/ConversationPanel/components/ModelSetupCard.vue';

let fixture: ReturnType<typeof createAgentWindowFixture>;
let wrapper: ReturnType<typeof mount> | undefined;
let failCatalog = false;
beforeEach(async () => {
    failCatalog = false;
    fixture = createAgentWindowFixture('main', undefined, {
        beforeQuery: ({ sql }) => {
            if (failCatalog && sql.includes('from "models"'))
                throw new Error('catalog unavailable');
        },
    });
    await fixture.window.ready;
    (await createTestWindowPresentation('main')).install();
    setLocale('zh-CN');
});
afterEach(async () => {
    wrapper?.unmount();
    wrapper = undefined;
    await fixture.window.dispose();
});
async function card() {
    wrapper = mount(ModelSetupCard);
    await flushPromises();
    return wrapper;
}
async function changed() {
    await emit(AppEvent.AI_MODELS_UPDATED, { updatedAt: Date.now() });
    await flushPromises();
}

describe('model setup reply', () => {
    it('user has no models when configuration changes then sees only actions valid for the current configuration', async () => {
        fixture.database.exec('DELETE FROM models');
        const view = await card();
        expect(view.text()).toContain('暂无可用模型');
        expect(view.findAll('button').map((button) => button.text())).toEqual(['添加模型']);
        fixture.database.exec(
            `INSERT INTO models (id, provider_id, name, model_id) VALUES (1, 1, 'Configured model', 'configured');`
        );
        await changed();
        expect(view.text()).toContain('暂无默认模型');
        expect(view.findAll('button').map((button) => button.text())).toEqual([
            '设置默认模型',
            '手动选择模型',
        ]);
        await view.findAll('button')[1]!.trigger('click');
        expect(view.emitted('chooseModel')).toHaveLength(1);
        expect(view.emitted('retry')).toBeUndefined();
        fixture.database.exec('UPDATE models SET is_default = 1');
        await changed();
        expect(view.text()).toContain('已配置模型');
        expect(view.text()).toContain('点击重试，继续刚刚的问题');
        expect(view.findAll('button').map((button) => button.text())).toEqual(['重试']);
        expect(view.emitted('retry')).toBeUndefined();
        await view.get('button').trigger('click');
        expect(view.emitted('retry')).toHaveLength(1);
    });

    it('user has a disabled default provider when reading the card then must configure or choose a usable model', async () => {
        fixture.database.exec('UPDATE providers SET enabled = 0');
        const view = await card();
        expect(view.text()).toContain('暂无默认模型');
        expect(view.findAll('button').map((button) => button.text())).toEqual([
            '设置默认模型',
            '手动选择模型',
        ]);
    });

    it('user encounters a failed catalog read when opening the card then can retry the read without submitting a question', async () => {
        failCatalog = true;
        const view = await card();
        expect(view.get('[role="alert"]').text()).toContain('请重试');
        expect(view.text()).not.toContain('暂无可用模型');
        failCatalog = false;
        await view.get('button').trigger('click');
        await flushPromises();
        expect(view.text()).toContain('已配置模型');
        expect(view.find('[role="alert"]').exists()).toBe(false);
        expect(view.emitted('retry')).toBeUndefined();
    });
});
