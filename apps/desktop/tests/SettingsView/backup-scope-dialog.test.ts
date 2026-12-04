import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { setLocale } from '@/i18n';
import BackupScopeDialog from '@/views/SettingsView/components/DataManagement/components/BackupScopeDialog.vue';

let wrapper: VueWrapper;

function checkbox(name: string) {
    const control = document.querySelector<HTMLButtonElement>(
        `[role=checkbox][aria-label="${name}"]`
    );
    expect(control, name).not.toBeNull();
    return control!;
}

function submit() {
    return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent?.trim() === 'Export'
    )!;
}

function groupToggle(name: string) {
    const toggle = document.querySelector<HTMLButtonElement>(
        `button[aria-expanded][aria-label="${name}"]`
    );
    expect(toggle, name).not.toBeNull();
    return toggle!;
}

function choiceLabel(name: string) {
    return document.querySelector<HTMLLabelElement>(`label[for="${checkbox(name).id}"]`)!;
}

async function press(item: HTMLElement, key: string) {
    item.focus();
    item.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    await flushPromises();
}

beforeEach(async () => {
    setLocale('en-US');
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    wrapper = mount(BackupScopeDialog, {
        attachTo: document.body,
        props: { open: true, action: 'export', available: 'full', isLoading: false },
    });
    await flushPromises();
});

afterEach(async () => {
    wrapper.unmount();
    await flushPromises();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    setLocale('zh-CN');
});

it('user given all content when unchecking a child then sees a mixed group and can select its children together', async () => {
    checkbox('App preferences').click();
    await flushPromises();
    expect(checkbox('Settings').getAttribute('aria-checked')).toBe('mixed');
    expect(checkbox('Data').getAttribute('aria-checked')).toBe('true');
    checkbox('Settings').click();
    await flushPromises();
    expect(checkbox('App preferences').getAttribute('aria-checked')).toBe('true');
    submit().click();
    expect(wrapper.emitted('select')).toEqual([['full']]);
});

it('user given a partial selection when collapsing and reopening its group then keeps the same choices', async () => {
    checkbox('App preferences').click();
    await flushPromises();
    groupToggle('Settings').click();
    await flushPromises();
    expect(groupToggle('Settings').getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[role=checkbox][aria-label="App preferences"]')).toBeNull();
    expect(checkbox('Settings').getAttribute('aria-checked')).toBe('mixed');
    groupToggle('Settings').click();
    await flushPromises();
    expect(checkbox('App preferences').getAttribute('aria-checked')).toBe('false');
    expect(checkbox('Model services').getAttribute('aria-checked')).toBe('true');
    expect(groupToggle('Settings').getAttribute('aria-expanded')).toBe('true');
});

it('user given expanded backup groups when selecting a group then keeps both groups expanded', async () => {
    checkbox('Settings').click();
    await flushPromises();
    expect(groupToggle('Settings').getAttribute('aria-expanded')).toBe('true');
    expect(groupToggle('Data').getAttribute('aria-expanded')).toBe('true');
    expect(checkbox('App preferences').getAttribute('aria-checked')).toBe('false');
});

it('user given expanded backup choices when clicking a leaf label then toggles only that choice', async () => {
    choiceLabel('App preferences').click();
    await flushPromises();
    expect(checkbox('App preferences').getAttribute('aria-checked')).toBe('false');
    expect(checkbox('Model services').getAttribute('aria-checked')).toBe('true');
    choiceLabel('App preferences').click();
    await flushPromises();
    expect(checkbox('App preferences').getAttribute('aria-checked')).toBe('true');
});

it('user given backup groups when using arrow keys on a heading then navigates between headings without changing selection', async () => {
    await press(groupToggle('Settings'), 'ArrowDown');
    expect(document.activeElement).toBe(groupToggle('Tools'));
    await press(groupToggle('Tools'), 'ArrowDown');
    expect(document.activeElement).toBe(groupToggle('Data'));
    await press(groupToggle('Data'), 'ArrowUp');
    expect(document.activeElement).toBe(groupToggle('Tools'));
    await press(groupToggle('Tools'), 'ArrowUp');
    expect(document.activeElement).toBe(groupToggle('Settings'));
    expect(checkbox('Settings').getAttribute('aria-checked')).toBe('true');
});

it('user given tool choices when changing one then sees a mixed tools group without changing app settings', async () => {
    checkbox('Browser').click();
    await flushPromises();
    expect(checkbox('Tools').getAttribute('aria-checked')).toBe('mixed');
    expect(checkbox('Settings').getAttribute('aria-checked')).toBe('true');
    expect(checkbox('MCP servers').getAttribute('aria-checked')).toBe('true');
    checkbox('Tools').click();
    await flushPromises();
    expect(checkbox('Browser').getAttribute('aria-checked')).toBe('true');
    submit().click();
    expect(wrapper.emitted('select')).toEqual([['full']]);
});

it('user given a collapsed partial group when selecting it then sees all children selected after expanding', async () => {
    checkbox('App preferences').click();
    groupToggle('Settings').click();
    await flushPromises();
    checkbox('Settings').click();
    await flushPromises();
    expect(groupToggle('Settings').getAttribute('aria-expanded')).toBe('false');
    groupToggle('Settings').click();
    await flushPromises();
    expect(checkbox('App preferences').getAttribute('aria-checked')).toBe('true');
    expect(checkbox('Model services').getAttribute('aria-checked')).toBe('true');
    expect(checkbox('Tools').getAttribute('aria-checked')).toBe('true');
});

it('user given unavailable archive content when clicking its label then cannot select it or change choices while loading', async () => {
    await wrapper.setProps({ available: 'settings_only', action: 'import' });
    choiceLabel('Conversations').click();
    checkbox('Data').click();
    await flushPromises();
    expect(checkbox('Conversations').getAttribute('aria-checked')).toBe('false');
    expect(checkbox('Data').getAttribute('aria-checked')).toBe('false');
    expect(groupToggle('Data').disabled).toBe(true);
    await wrapper.setProps({ isLoading: true });
    groupToggle('Settings').click();
    choiceLabel('App preferences').click();
    await flushPromises();
    expect(groupToggle('Settings').getAttribute('aria-expanded')).toBe('true');
    expect(checkbox('App preferences').getAttribute('aria-checked')).toBe('true');
});

it.each([
    ['App preferences', 'preferences'],
    ['Model services', 'models'],
    ['Built-in tools', 'tools'],
    ['MCP servers', 'mcp'],
    ['Browser', 'browser'],
    ['Web search', 'webSearch'],
    ['Computer control', 'computerUse'],
    ['Conversations', 'conversations'],
    ['Search history', 'searchHistory'],
    ['Knowledge base', 'knowledge'],
])(
    'user given no content when selecting only %s then exports only that leaf',
    async (label, key) => {
        checkbox('Settings').click();
        checkbox('Tools').click();
        checkbox('Data').click();
        await flushPromises();
        expect(submit().disabled).toBe(true);
        checkbox(label).click();
        await flushPromises();
        expect(submit().disabled).toBe(false);
        submit().click();
        expect(wrapper.emitted('select')).toEqual([
            [
                {
                    selected: {
                        preferences: false,
                        models: false,
                        tools: false,
                        mcp: false,
                        browser: false,
                        webSearch: false,
                        computerUse: false,
                        conversations: false,
                        searchHistory: false,
                        knowledge: false,
                        [key]: true,
                    },
                },
            ],
        ]);
    }
);

it('user given settings-only content when selecting its group then cannot enable absent data', async () => {
    await wrapper.setProps({ available: 'settings_only', action: 'import' });
    expect(checkbox('Data').disabled).toBe(true);
    expect(checkbox('Conversations').disabled).toBe(true);
    expect(checkbox('Search history').disabled).toBe(true);
    expect(checkbox('Settings').getAttribute('aria-checked')).toBe('true');
    checkbox('Data').click();
    await flushPromises();
    expect(checkbox('Data').getAttribute('aria-checked')).toBe('false');
});

it('user given an archive with two leaves when choosing one then imports only that available content', async () => {
    await wrapper.setProps({
        action: 'import',
        available: {
            selected: {
                preferences: true,
                models: false,
                tools: false,
                mcp: false,
                browser: false,
                webSearch: false,
                computerUse: false,
                conversations: false,
                searchHistory: true,
                knowledge: false,
            },
        },
    });
    expect(checkbox('Model services').disabled).toBe(true);
    expect(checkbox('Tools').disabled).toBe(true);
    expect(checkbox('Conversations').disabled).toBe(true);
    checkbox('Settings').click();
    await flushPromises();
    [...document.querySelectorAll<HTMLButtonElement>('button')]
        .find((button) => button.textContent?.trim() === 'Import')!
        .click();
    expect(wrapper.emitted('select')).toEqual([
        [
            {
                selected: {
                    preferences: false,
                    models: false,
                    tools: false,
                    mcp: false,
                    browser: false,
                    webSearch: false,
                    computerUse: false,
                    conversations: false,
                    searchHistory: true,
                    knowledge: false,
                },
            },
        ],
    ]);
});

it('user given a previous partial selection when reopening then gets the available choices reset and locked during export', async () => {
    checkbox('App preferences').click();
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    expect(checkbox('App preferences').getAttribute('aria-checked')).toBe('true');
    await wrapper.setProps({ isLoading: true });
    expect(
        [...document.querySelectorAll<HTMLButtonElement>('[role=checkbox]')].every(
            (control) => control.disabled
        )
    ).toBe(true);
    expect(submit().disabled).toBe(true);
    submit().click();
    expect(wrapper.emitted('select')).toBeUndefined();
});
