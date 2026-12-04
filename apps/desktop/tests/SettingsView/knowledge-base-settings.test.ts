import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setLocale } from '@/i18n';
import KnowledgeBaseSection from '@/views/SettingsView/components/KnowledgeBase/index.vue';

import { getTauriInvokeCalls, mockTauriCommand } from '../utils/tauri';

let wrapper: VueWrapper | undefined;
let models = [
    {
        id: 'embedding-gemma',
        label: 'EmbeddingGemma 270M',
        role: 'default',
        installed: false,
        active: false,
        totalBytes: 207 * 1024 * 1024,
        installedBytes: 0,
        busy: false,
    },
    {
        id: 'harrier-0.6b',
        label: 'Harrier 0.6B',
        role: 'quality',
        installed: true,
        active: false,
        totalBytes: 408 * 1024 * 1024,
        installedBytes: 408 * 1024 * 1024,
        busy: false,
    },
];

async function open() {
    wrapper = mount(KnowledgeBaseSection, { attachTo: document.body });
    await flushPromises();
    return wrapper;
}

function button(label: string) {
    return [...wrapper!.findAll('button')].find((candidate) => candidate.text().trim() === label);
}

async function confirmCleanup() {
    await button('清理暂存（1 MB）')!.trigger('click');
    await flushPromises();
    const dialog = document.querySelector('[role="alertdialog"]')!;
    const confirmButton = [...dialog.querySelectorAll('button')].find(
        (candidate) => candidate.textContent?.trim() === '清理暂存'
    )!;
    confirmButton.click();
    await flushPromises();
}

beforeEach(() => {
    setLocale('zh-CN');
    models = [
        {
            id: 'embedding-gemma',
            label: 'EmbeddingGemma 270M',
            role: 'default',
            installed: false,
            active: false,
            totalBytes: 207 * 1024 * 1024,
            installedBytes: 0,
            busy: false,
        },
        {
            id: 'harrier-0.6b',
            label: 'Harrier 0.6B',
            role: 'quality',
            installed: true,
            active: false,
            totalBytes: 408 * 1024 * 1024,
            installedBytes: 408 * 1024 * 1024,
            busy: false,
        },
    ];
    mockTauriCommand('knowledge_model_status', () => structuredClone(models));
    mockTauriCommand('knowledge_model_select', (payload) => {
        const id = (payload as { id: string }).id;
        models = models.map((model) => ({ ...model, active: model.id === id }));
    });
    mockTauriCommand('knowledge_model_remove', () => undefined);
    mockTauriCommand('knowledge_index_status', () => ({
        present: true,
        chunks: 12_480,
        builtAt: '2026-12-01T00:00:00.000Z',
        bytes: 1024,
    }));
    mockTauriCommand('knowledge_index_remove', () => undefined);
    mockTauriCommand('knowledge_model_cleanup_preview', () => 1024 * 1024);
    mockTauriCommand('knowledge_model_cleanup', () => 1024 * 1024);
    mockTauriCommand('knowledge_extension_host_status', () => ({
        supported: true,
        registeredBrowsers: [],
        hostPath: 'C:/TouchAI/touchai-native-host.exe',
        manifestPath: 'C:/Users/Test/AppData/Local/TouchAI/extension/manifest.json',
        extensionId: 'fckfppimcpioohhbkckaaoioaaiklalg',
    }));
    mockTauriCommand('knowledge_extension_host_register', () => ({
        supported: true,
        registeredBrowsers: ['Chrome', 'Edge'],
        hostPath: 'C:/TouchAI/touchai-native-host.exe',
        manifestPath: 'C:/Users/Test/AppData/Local/TouchAI/extension/manifest.json',
        extensionId: 'fckfppimcpioohhbkckaaoioaaiklalg',
    }));
});

afterEach(async () => {
    wrapper?.unmount();
    wrapper = undefined;
    await flushPromises();
    document.body.innerHTML = '';
});

describe('given the user manages semantic search models', () => {
    describe.each(['zh-CN', 'en-US'] as const)('given the settings language is %s', (locale) => {
        it.each([
            ['knowledge_model_network_failed', '检查网络', 'Check your connection'],
            ['knowledge_model_verification_failed', '校验失败', 'failed verification'],
            ['knowledge_model_storage_full', '释放空间', 'Free up disk space'],
            ['knowledge_model_storage_failed', '检查存储位置', 'storage location'],
        ])(
            'user receives a recovery action after a download fails with %s',
            async (code, zh, en) => {
                setLocale(locale);
                mockTauriCommand('knowledge_model_install', () => Promise.reject(code));
                await open();
                const download = locale === 'zh-CN' ? '下载' : 'Download';
                await button(download)!.trigger('click');
                await flushPromises();
                expect(wrapper!.get('[role="alert"]').text()).toContain(
                    locale === 'zh-CN' ? zh : en
                );
                expect(button(download)!.attributes('disabled')).toBeUndefined();
            }
        );
    });

    it.each([
        ['下载', 'knowledge_model_install', '下载失败'],
        ['启用', 'knowledge_model_select', '启用失败'],
        ['移除', 'knowledge_model_remove', '移除失败'],
    ])(
        'user retries a failed %s operation and sees the error until the retry succeeds',
        async (label, command, message) => {
            let failed = true;
            mockTauriCommand(command!, () => {
                if (failed) throw new Error('fixture operation unavailable');
            });
            await open();
            button(label!)!.element.focus();
            await button(label!)!.trigger('click');
            await flushPromises();

            expect(wrapper!.get('[role="alert"]').text()).toContain(message);
            expect(wrapper!.text()).toContain('Harrier 0.6B');
            expect(button(label!)!.attributes('disabled')).toBeUndefined();
            expect(document.activeElement).toBe(button(label!)!.element);

            failed = false;
            await button(label!)!.trigger('click');
            await flushPromises();
            expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
        }
    );

    it('user cannot start conflicting model operations while a download is pending', async () => {
        const download = Promise.withResolvers<void>();
        mockTauriCommand('knowledge_model_install', () => download.promise);
        await open();
        await button('下载')!.trigger('click');
        await flushPromises();
        try {
            expect(button('启用')!.attributes('disabled')).toBeDefined();
            expect(button('移除')!.attributes('disabled')).toBeDefined();
            expect(button('清理暂存（1 MB）')!.attributes('disabled')).toBeDefined();
        } finally {
            download.resolve();
            await flushPromises();
        }
        expect(button('启用')!.attributes('disabled')).toBeUndefined();
    });

    it('user reopens settings during an existing download and cannot modify the busy model', async () => {
        models[0]!.busy = true;
        await open();
        expect(button('下载中…')!.attributes('disabled')).toBeDefined();
        expect(button('启用')!.attributes('disabled')).toBeDefined();
        expect(button('移除')!.attributes('disabled')).toBeDefined();
        expect(button('清理暂存（1 MB）')!.attributes('disabled')).toBeDefined();

        models[0]!.busy = false;
        await button('刷新状态')!.trigger('click');
        await flushPromises();
        expect(button('下载')!.attributes('disabled')).toBeUndefined();
        expect(button('启用')!.attributes('disabled')).toBeUndefined();
    });

    it.each([
        ['model status', 'knowledge_model_status'],
        ['index status', 'knowledge_index_status'],
        ['cleanup estimate', 'knowledge_model_cleanup_preview'],
        ['extension status', 'knowledge_extension_host_status'],
    ])(
        'user retries unavailable %s and receives current status without a false empty state',
        async (_name, command) => {
            models[1]!.active = true;
            mockTauriCommand(command!, () => {
                throw new Error('fixture status unavailable');
            });
            await open();
            expect(wrapper!.get('[role="alert"]').text()).toContain('读取失败');
            expect(wrapper!.text()).not.toContain('尚未建立');
            expect(wrapper!.text()).not.toContain('已安装 0 个模型');

            mockTauriCommand('knowledge_model_status', () => structuredClone(models));
            mockTauriCommand('knowledge_index_status', () => ({
                present: true,
                chunks: 42,
                builtAt: '2026-12-01',
                bytes: 2048,
            }));
            mockTauriCommand('knowledge_model_cleanup_preview', () => 1024 * 1024);
            mockTauriCommand('knowledge_extension_host_status', () => ({ supported: false }));
            await button('重试')!.trigger('click');
            await flushPromises();
            expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
            expect(wrapper!.text()).toContain('42 段 · 已就绪');
        }
    );

    it('user retries a failed cleanup and keeps the error until cleanup succeeds', async () => {
        mockTauriCommand('knowledge_model_cleanup', () => {
            throw new Error('fixture cleanup unavailable');
        });
        await open();
        await confirmCleanup();
        expect(wrapper!.get('[role="alert"]').text()).toContain('清理失败');
        expect(button('清理暂存（1 MB）')!.attributes('disabled')).toBeUndefined();

        mockTauriCommand('knowledge_model_cleanup', () => 1024 * 1024);
        mockTauriCommand('knowledge_model_cleanup_preview', () => 0);
        await confirmCleanup();
        expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
        expect(button('清理暂存')!.attributes('disabled')).toBeDefined();
    });

    it('user recovers a status read after an operation fails and still sees the operation error', async () => {
        mockTauriCommand('knowledge_model_install', () => {
            mockTauriCommand('knowledge_model_cleanup_preview', () => {
                throw new Error('fixture status unavailable');
            });
            throw new Error('fixture download unavailable');
        });
        await open();
        await button('下载')!.trigger('click');
        await flushPromises();
        expect(wrapper!.get('[role="alert"]').text()).toContain('下载失败');
        expect(wrapper!.get('[role="alert"]').text()).toContain('读取失败');

        mockTauriCommand('knowledge_model_cleanup_preview', () => 1024 * 1024);
        await button('重试')!.trigger('click');
        await flushPromises();
        expect(wrapper!.get('[role="alert"]').text()).toContain('下载失败');
        expect(wrapper!.get('[role="alert"]').text()).not.toContain('读取失败');
        expect(button('下载')!.attributes('disabled')).toBeUndefined();
    });

    it('user retries a failed rebuild and retains the existing index until removal succeeds', async () => {
        models[1]!.active = true;
        mockTauriCommand('knowledge_index_remove', () => {
            throw new Error('fixture index unavailable');
        });
        await open();
        await button('重建')!.trigger('click');
        await flushPromises();
        expect(wrapper!.get('[role="alert"]').text()).toContain('重建失败');
        expect(wrapper!.text()).toContain('12480 段 · 已就绪');

        mockTauriCommand('knowledge_index_remove', () => undefined);
        mockTauriCommand('knowledge_index_status', () => ({
            present: false,
            chunks: null,
            builtAt: null,
            bytes: 0,
        }));
        await button('重建')!.trigger('click');
        await flushPromises();
        expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
        expect(wrapper!.text()).toContain('尚未建立');
    });

    it('user enables one installed model without downloading or silently choosing it', async () => {
        await open();

        expect(wrapper!.text()).toContain('Harrier 0.6B');
        expect(wrapper!.text()).toContain('已安装');
        expect(button('启用')).toBeDefined();

        button('启用')!.trigger('click');
        await flushPromises();

        expect(getTauriInvokeCalls()).toContainEqual({
            cmd: 'knowledge_model_select',
            payload: { id: 'harrier-0.6b' },
        });
        expect(wrapper!.text()).toContain('已启用');
    });

    it('user registers the native host for Chrome and Edge from settings', async () => {
        await open();

        expect(wrapper!.text()).toContain('未注册');
        button('注册本机宿主')!.trigger('click');
        await flushPromises();

        expect(getTauriInvokeCalls()).toContainEqual({
            cmd: 'knowledge_extension_host_register',
            payload: undefined,
        });
        expect(wrapper!.text()).toContain('已注册：Chrome、Edge');
    });

    it('user sees how much the temporary cleanup would release before confirming', async () => {
        await open();

        expect(wrapper!.text()).toContain('清理暂存（1 MB）');
    });

    it('user sees the chunk count and rebuilds only the active index', async () => {
        models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
        await open();

        expect(wrapper!.text()).toContain('12480 段 · 已就绪');

        button('重建')!.trigger('click');
        await flushPromises();

        expect(getTauriInvokeCalls()).toContainEqual({
            cmd: 'knowledge_index_remove',
            payload: { modelId: 'harrier-0.6b' },
        });
    });
});
