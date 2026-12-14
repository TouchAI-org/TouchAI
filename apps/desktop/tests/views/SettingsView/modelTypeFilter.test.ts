import { createTestWindowPresentation } from '@tests/utils/windowPresentation';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Model, Provider } from '@/app/api/models/administration';
import { setLocale } from '@/i18n';
import ModelList from '@/views/SettingsView/components/AiServices/components/ModelList.vue';

const provider: Provider = {
    id: 1,
    name: 'Gateway',
    driver: 'openai-compatible',
    api_endpoint: 'https://fixture.invalid/v1',
    api_key: null,
    config_json: null,
    logo: 'openai',
    enabled: 1,
    is_builtin: 0,
    created_at: '',
    updated_at: '',
};

function model(id: number, name: string, operations?: Record<string, object>): Model {
    return {
        id,
        provider_id: 1,
        name,
        model_id: `vendor/model-${id}`,
        is_default: 0,
        last_used_at: null,
        attachment: 0,
        modalities: null,
        open_weights: 0,
        reasoning: 0,
        reasoning_options: null,
        release_date: null,
        temperature: 0,
        tool_call: 0,
        knowledge: null,
        context_limit: null,
        output_limit: null,
        is_custom_metadata: 0,
        upstream_metadata:
            operations === undefined
                ? null
                : JSON.stringify({ operations: JSON.stringify(operations) }),
        created_at: '',
        updated_at: '',
    };
}

const models = [
    model(1, 'Chat', { language: {} }),
    model(2, 'Canvas', { image: {} }),
    model(3, 'Vectors', { embedding: {} }),
    model(4, 'Rank', { rerank: {} }),
    model(5, 'Mixed', { language: {}, image: {} }),
    model(6, 'Unspecified'),
];
const wrappers: ReturnType<typeof mount>[] = [];

beforeEach(async () => {
    setLocale('zh-CN');
    (await createTestWindowPresentation('settings')).install();
});

afterEach(() => {
    for (const wrapper of wrappers.splice(0)) wrapper.unmount();
    document.body.innerHTML = '';
});

function list() {
    const wrapper = mount(ModelList, {
        props: { providerId: 1, models, defaultModelId: null, provider },
        attachTo: document.body,
    });
    wrappers.push(wrapper);
    return wrapper;
}

function visibleNames(wrapper: ReturnType<typeof list>) {
    return wrapper.findAll('h4').map((heading) => heading.text());
}

async function chooseType(wrapper: ReturnType<typeof list>, label: string) {
    await wrapper.get('[role="combobox"][aria-label="模型类型"]').trigger('keydown', {
        key: 'Enter',
    });
    await flushPromises();
    const option = Array.from(document.querySelectorAll('[role="option"]')).find(
        (element) => element.textContent?.trim() === label
    );
    expect(option, `Missing type option: ${label}`).toBeDefined();
    option!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    await flushPromises();
    expect(wrapper.get('[role="combobox"]').text()).toContain(label);
}

describe('given model types in the settings list', () => {
    it.each([
        ['聊天', ['Chat', 'Mixed']],
        ['图片', ['Canvas', 'Mixed']],
        ['嵌入', ['Vectors']],
        ['重排', ['Rank']],
        ['未知类型', ['Unspecified']],
    ])('user chooses %s then sees only models of that type', async (label, names) => {
        const wrapper = list();
        await chooseType(wrapper, label);
        expect(visibleNames(wrapper)).toEqual(names);
    });

    it('user selects a type and searches then sees their intersection and can restore all models', async () => {
        const wrapper = list();
        await chooseType(wrapper, '图片');
        await wrapper.get('input').setValue('mixed');
        expect(visibleNames(wrapper)).toEqual(['Mixed']);
        await wrapper.get('input').setValue('absent');
        expect(visibleNames(wrapper)).toEqual([]);
        const clear = wrapper.findAll('button').find((button) => button.text() === '清除筛选');
        expect(clear).toBeDefined();
        await clear!.trigger('click');
        expect(visibleNames(wrapper)).toHaveLength(models.length);
        expect(wrapper.get('[role="combobox"]').text()).toContain('全部类型');
    });

    it('user switches providers after filtering then sees the new provider without a stale type filter', async () => {
        const wrapper = list();
        await chooseType(wrapper, '图片');
        await wrapper.setProps({
            providerId: 2,
            provider: { ...provider, id: 2 },
            models: [{ ...model(7, 'Other chat', { language: {} }), provider_id: 2 }],
        });
        expect(visibleNames(wrapper)).toEqual(['Other chat']);
        expect(wrapper.get('[role="combobox"]').text()).toContain('全部类型');
    });

    it('user receives a refreshed type declaration while filtering then sees only the current matching models', async () => {
        const wrapper = list();
        await chooseType(wrapper, '图片');
        await wrapper.setProps({
            models: models.map((item) =>
                item.id === 2 ? model(2, 'Canvas', { language: {} }) : item
            ),
        });
        expect(visibleNames(wrapper)).toEqual(['Mixed']);
    });

    it('user filters a group and confirms deleting it then deletes only the displayed models', async () => {
        const wrapper = list();
        await chooseType(wrapper, '图片');
        await wrapper.get('button[aria-label="删除分组"]').trigger('click');
        await flushPromises();
        const dialog = new DOMWrapper(document.querySelector('[role="alertdialog"]')!);
        const confirm = dialog.findAll('button').find((button) => button.text() === '删除');
        expect(confirm).toBeDefined();
        await confirm!.trigger('click');
        await flushPromises();
        expect(wrapper.emitted('delete')).toEqual([
            [2, true],
            [5, false],
        ]);
    });

    it('user reads a settings model then finds circular type icons immediately after its name', () => {
        const wrapper = list();
        const mixed = wrapper.findAll('h4').find((heading) => heading.text() === 'Mixed')!;
        const icons = new DOMWrapper(mixed.element.nextElementSibling!).findAll('[role="img"]');
        expect(icons.map((icon) => icon.attributes('aria-label'))).toEqual(['聊天', '图片']);
        expect(icons.every((icon) => icon.classes().includes('rounded-full'))).toBe(true);
    });

    it('user switches to English then reads localized types without a second type subtitle', async () => {
        const wrapper = list();
        setLocale('en-US');
        await wrapper.vm.$nextTick();
        expect(wrapper.get('[role="combobox"][aria-label="Model type"]').text()).toContain(
            'All types'
        );
        expect(wrapper.findAll('[role="img"][aria-label="Chat"]')).toHaveLength(2);
        expect(wrapper.findAll('[role="img"][aria-label="Image"]')).toHaveLength(2);
    });
});
