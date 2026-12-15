import { emit, listen } from '@tauri-apps/api/event';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    KnowledgeExtensionHostStatus,
    KnowledgeIndexProgress,
    KnowledgeModelStatus,
} from '@/app/api/settings/knowledge';
import type {
    KnowledgeIndexControlEvent,
    KnowledgeIndexState,
} from '@/app/api/windows/eventContracts';
import { setLocale } from '@/i18n';
import { knowledgeIndexProgress } from '@/modules/knowledge/public';
import KnowledgeBaseSection from '@/views/SettingsView/components/KnowledgeBase/index.vue';

import { getTauriInvokeCalls, mockTauriCommand } from '../utils/tauri';

let wrapper: VueWrapper | undefined;
const labels = {
    'zh-CN': {
        register: '注册本机宿主',
        unregister: '取消注册',
        refresh: '刷新状态',
        repaired: '安装包重新安装',
        mismatch: '与安装包校验不符',
        unreadable: '读取权限',
        registerFailed: '注册失败',
        unregisterFailed: '取消注册失败',
        unsupported: '当前平台暂不支持自动注册',
        retry: '重试',
        statusFailed: '读取失败',
        busy: '处理中…',
    },
    'en-US': {
        register: 'Register native host',
        unregister: 'Unregister',
        refresh: 'Refresh status',
        repaired: 'Reinstall',
        mismatch: 'Reinstall',
        unreadable: 'permission',
        registerFailed: 'Could not register',
        unregisterFailed: 'Could not unregister',
        unsupported: 'Automatic registration is not supported here',
        retry: 'Retry',
        statusFailed: 'Could not read status',
        busy: 'Working…',
    },
} as const;

function hostStatus(
    overrides: Partial<KnowledgeExtensionHostStatus> = {}
): KnowledgeExtensionHostStatus {
    return {
        supported: true,
        integrity: 'verified',
        registeredBrowsers: [],
        hostPath: 'C:/TouchAI/resources/tools/native-host/touchai-native-host.exe',
        manifestPath: 'C:/Users/Test/AppData/Local/TouchAI/extension/com.touchai.knowledge.json',
        extensionId: 'fckfppimcpioohhbkckaaoioaaiklalg',
        ...overrides,
    };
}

function damaged(integrity: 'missing' | 'mismatch' | 'unreadable') {
    return hostStatus({ integrity, hostPath: null });
}

let models: KnowledgeModelStatus[] = [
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

/** A failed row offers the same 重试 word as the notice, so an action needs its region. */
function rowButton(label: string) {
    return [...wrapper!.findAll('button')].find(
        (candidate) =>
            candidate.text().trim() === label && !candidate.element.closest('[role="alert"]')
    );
}

function alertButton(label: string) {
    return [...wrapper!.findAll('button')].find(
        (candidate) =>
            candidate.text().trim() === label &&
            Boolean(candidate.element.closest('[role="alert"]'))
    );
}

/** The model marked as enabled, read from the badge rather than from any ref. */
function enabledModel(): string {
    const cards = wrapper!.findAll('article');
    const card = cards.find((candidate) => candidate.text().includes('已启用'));
    return card?.text() ?? '';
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

const OWNER = 'test-owner';
const IDLE_PROGRESS: KnowledgeIndexProgress = {
    phase: 'idle',
    modelId: null,
    done: 0,
    total: 0,
};

/** What the owner window holds right now, so a poll and its answer cannot disagree. */
let indexHeld: KnowledgeIndexState = { ownerId: OWNER, revision: 0, progress: IDLE_PROGRESS };
let indexOwner: (() => void) | null = null;

function releaseIndexOwner(): void {
    indexOwner?.();
    indexOwner = null;
}

function sameProgress(one: KnowledgeIndexProgress, other: KnowledgeIndexProgress): boolean {
    return (
        one.phase === other.phase &&
        one.modelId === other.modelId &&
        one.done === other.done &&
        one.total === other.total
    );
}

/** Moves the owner's task, which is the only thing that gives it a newer version. */
function ownerState(progress: KnowledgeIndexProgress, ownerId = OWNER): KnowledgeIndexState {
    if (ownerId !== indexHeld.ownerId || !sameProgress(indexHeld.progress, progress)) {
        indexHeld = { ownerId, revision: indexHeld.revision + 1, progress };
    }
    return indexHeld;
}

async function pushIndex(progress: KnowledgeIndexProgress): Promise<void> {
    indexHeld = { ownerId: OWNER, revision: indexHeld.revision + 1, progress };
    await emit('knowledge-index:progress', indexHeld);
}

function ownerTask(
    phase: KnowledgeIndexProgress['phase'],
    modelId: string | null,
    done: number,
    total = 2
): KnowledgeIndexProgress {
    return { phase, modelId, done, total };
}

/** The owner every row meets: each control is answered from the one state it holds. */
async function serveIndex(
    answer?: (action: KnowledgeIndexControlEvent['action']) => KnowledgeIndexProgress,
    actions?: string[]
) {
    releaseIndexOwner();
    indexOwner = await listen<KnowledgeIndexControlEvent>('knowledge-index:control', (event) => {
        actions?.push(event.payload.action);
        const progress =
            !answer || event.payload.action === 'poll'
                ? indexHeld.progress
                : answer(event.payload.action);
        const held = indexHeld;
        const state = ownerState(progress);
        // A control that moved the task publishes it first, at the version the answer repeats.
        if (state !== held) void emit('knowledge-index:progress', state).catch(() => undefined);
        void emit('knowledge-index:ack', {
            requestId: event.payload.requestId,
            ...state,
        }).catch(() => undefined);
    });
    return () => releaseIndexOwner();
}

/** Records what arrives and answers only the reads, so a control hits its own deadline. */
async function recordControls(actions: string[]): Promise<() => void> {
    releaseIndexOwner();
    indexOwner = await listen<KnowledgeIndexControlEvent>('knowledge-index:control', (event) => {
        actions.push(event.payload.action);
        if (event.payload.action !== 'poll') return;
        void emit('knowledge-index:ack', {
            requestId: event.payload.requestId,
            ...indexHeld,
        }).catch(() => undefined);
    });
    return () => releaseIndexOwner();
}

/** Answers reads now; a control answer is frozen as the state held when that request landed. */
async function queueIndexControls(
    actions: string[],
    move: (action: KnowledgeIndexControlEvent['action']) => KnowledgeIndexProgress | null
) {
    const owed: ({ requestId: string } & KnowledgeIndexState)[] = [];
    releaseIndexOwner();
    indexOwner = await listen<KnowledgeIndexControlEvent>('knowledge-index:control', (event) => {
        const { action, requestId } = event.payload;
        actions.push(action);
        if (action === 'poll') {
            void emit('knowledge-index:ack', { requestId, ...indexHeld }).catch(() => undefined);
            return;
        }
        const moved = move(action);
        const held = indexHeld;
        const state = moved ? ownerState(moved) : indexHeld;
        // The task moves when the control arrives, and that is the state the answer keeps forever.
        if (state !== held) void emit('knowledge-index:progress', state).catch(() => undefined);
        owed.push({ requestId, ...state });
    });
    return {
        /** Delivers the oldest answer the owner still owes, exactly as it was frozen. */
        answer: async () => {
            const reply = owed.shift();
            if (!reply) throw new Error('the owner owes no answer');
            await emit('knowledge-index:ack', reply);
        },
        /** Repeats that same frozen answer, as an owner that lost track of it would. */
        deliver: async () => {
            const reply = owed[0];
            if (!reply) throw new Error('the owner owes no answer');
            await emit('knowledge-index:ack', reply);
        },
    };
}

/** How many index controls actually left this window, counted on the native bus. */
function sentControls(): number {
    return sentActions().length;
}

/** Which actions left this window, in the order they were put on the native bus. */
function sentActions(): string[] {
    return getTauriInvokeCalls('plugin:event|emit_to')
        .filter(
            (call) =>
                (call.payload as { event?: string } | undefined)?.event ===
                'knowledge-index:control'
        )
        .map(
            (call) =>
                (call.payload as { payload?: { action?: string } } | undefined)?.payload?.action ??
                ''
        );
}

beforeEach(async () => {
    setLocale('zh-CN');
    indexHeld = { ownerId: OWNER, revision: 0, progress: IDLE_PROGRESS };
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
    mockTauriCommand('knowledge_extension_host_status', () => hostStatus());
    mockTauriCommand('knowledge_extension_host_register', () =>
        hostStatus({ registeredBrowsers: ['Chrome', 'Edge'] })
    );
    await serveIndex();
});

afterEach(async () => {
    releaseIndexOwner();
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
            mockTauriCommand('knowledge_extension_host_status', () =>
                hostStatus({ supported: false, integrity: 'unsupported', hostPath: null })
            );
            await button('重试')!.trigger('click');
            await flushPromises();
            expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
            // Nothing validated the on-disk rows, so they report built rather than ready.
            expect(wrapper!.text()).toContain('42 段 · 待验证');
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
        // The failed removal left the on-disk index in place, unvalidated but not lost.
        expect(wrapper!.text()).toContain('12480 段 · 待验证');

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

    it('user unregisters a damaged native host that is still configured correctly', async () => {
        mockTauriCommand('knowledge_extension_host_status', () =>
            hostStatus({ integrity: 'mismatch', hostPath: null, registeredBrowsers: ['Chrome'] })
        );
        mockTauriCommand('knowledge_extension_host_unregister', () =>
            hostStatus({ integrity: 'mismatch', hostPath: null })
        );
        await open();

        expect(wrapper!.text()).toContain('已注册：Chrome');
        expect(button('注册本机宿主')!.attributes('disabled')).toBeDefined();
        await button('取消注册')!.trigger('click');
        await flushPromises();

        expect(getTauriInvokeCalls()).toContainEqual({
            cmd: 'knowledge_extension_host_unregister',
            payload: undefined,
        });
        expect(wrapper!.text()).toContain('未注册');
    });

    it('user unregisters a verified native host that browsers still point at', async () => {
        mockTauriCommand('knowledge_extension_host_status', () =>
            hostStatus({ registeredBrowsers: ['Chrome', 'Edge'] })
        );
        mockTauriCommand('knowledge_extension_host_unregister', () => hostStatus());
        await open();

        expect(button('取消注册')!.attributes('disabled')).toBeUndefined();
        await button('取消注册')!.trigger('click');
        await flushPromises();

        expect(getTauriInvokeCalls()).toContainEqual({
            cmd: 'knowledge_extension_host_unregister',
            payload: undefined,
        });
        expect(wrapper!.text()).toContain('未注册');
        expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
    });

    it('user gets a localized unregister failure instead of the raw error', async () => {
        mockTauriCommand('knowledge_extension_host_status', () =>
            hostStatus({ registeredBrowsers: ['Chrome'] })
        );
        mockTauriCommand('knowledge_extension_host_unregister', () =>
            Promise.reject('os error 5 at line 42')
        );
        await open();
        await button('取消注册')!.trigger('click');
        await flushPromises();

        expect(wrapper!.get('[role="alert"]').text()).toContain('取消注册失败');
        expect(wrapper!.text()).not.toContain('os error 5');
    });

    describe.each(['zh-CN', 'en-US'] as const)('given the settings language is %s', (locale) => {
        it.each([
            ['missing', 'repaired'],
            ['mismatch', 'mismatch'],
            ['unreadable', 'unreadable'],
        ] as const)(
            'user cannot register a %s native host and is told how to recover it',
            async (integrity, text) => {
                setLocale(locale);
                mockTauriCommand('knowledge_extension_host_status', () => damaged(integrity));
                await open();

                expect(wrapper!.text()).toContain(labels[locale][text]);
                expect(button(labels[locale].register)!.attributes('disabled')).toBeDefined();
                expect(button(labels[locale].unregister)).toBeUndefined();
            }
        );

        it('user on an unsupported platform sees no native host failure and no register action', async () => {
            setLocale(locale);
            mockTauriCommand('knowledge_extension_host_status', () =>
                hostStatus({ supported: false, integrity: 'unsupported', hostPath: null })
            );
            await open();

            expect(wrapper!.text()).toContain(labels[locale].unsupported);
            expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
            expect(wrapper!.text()).not.toContain(labels[locale].repaired);
            expect(button(labels[locale].register)).toBeUndefined();
            expect(button(labels[locale].refresh)).toBeUndefined();
        });

        it('user repairs the install and registers again after refreshing the status', async () => {
            setLocale(locale);
            let current = damaged('missing');
            mockTauriCommand('knowledge_extension_host_status', () => current);
            mockTauriCommand('knowledge_extension_host_register', () =>
                hostStatus({ registeredBrowsers: ['Chrome', 'Edge'] })
            );
            await open();
            expect(button(labels[locale].register)!.attributes('disabled')).toBeDefined();

            current = hostStatus();
            await button(labels[locale].refresh)!.trigger('click');
            await flushPromises();
            expect(button(labels[locale].register)!.attributes('disabled')).toBeUndefined();

            await button(labels[locale].register)!.trigger('click');
            await flushPromises();
            expect(wrapper!.text()).toContain(
                locale === 'zh-CN' ? '已注册：Chrome、Edge' : 'Registered: Chrome、Edge'
            );
        });

        it('user gets the recovery action when a verified host fails the register check', async () => {
            setLocale(locale);
            let reads = 0;
            mockTauriCommand('knowledge_extension_host_status', () => {
                reads += 1;
                return reads === 1
                    ? hostStatus()
                    : hostStatus({ integrity: 'mismatch', hostPath: null });
            });
            mockTauriCommand('knowledge_extension_host_register', () => {
                throw new Error('knowledge_native_host_mismatch');
            });
            await open();
            expect(button(labels[locale].register)!.attributes('disabled')).toBeUndefined();

            await button(labels[locale].register)!.trigger('click');
            await flushPromises();

            expect(wrapper!.get('[role="alert"]').text()).toContain(labels[locale].mismatch);
            expect(button(labels[locale].register)!.attributes('disabled')).toBeDefined();
            expect(wrapper!.text()).not.toContain(locale === 'zh-CN' ? '已注册' : 'Registered:');
        });

        it('user gets a localized register failure instead of the raw error', async () => {
            setLocale(locale);
            mockTauriCommand('knowledge_extension_host_register', () =>
                Promise.reject('os error 5 at line 42')
            );
            await open();
            await button(labels[locale].register)!.trigger('click');
            await flushPromises();

            expect(wrapper!.get('[role="alert"]').text()).toContain(labels[locale].registerFailed);
            expect(wrapper!.text()).not.toContain('os error 5');
        });

        it('user keeps the register error and gets a retry when the status re-read fails too', async () => {
            setLocale(locale);
            let statusBroken = false;
            mockTauriCommand('knowledge_extension_host_status', () => {
                if (statusBroken) throw new Error('fixture status unavailable');
                return hostStatus();
            });
            mockTauriCommand('knowledge_extension_host_register', () => {
                throw new Error('knowledge_native_host_mismatch');
            });
            await open();

            statusBroken = true;
            await button(labels[locale].register)!.trigger('click');
            await flushPromises();

            expect(wrapper!.get('[role="alert"]').text()).toContain(labels[locale].mismatch);
            expect(wrapper!.text()).toContain(labels[locale].statusFailed);
            expect(button(labels[locale].retry)!.attributes('disabled')).toBeUndefined();
            expect(button(labels[locale].register)!.attributes('disabled')).toBeDefined();

            statusBroken = false;
            await button(labels[locale].retry)!.trigger('click');
            await flushPromises();

            expect(wrapper!.text()).not.toContain(labels[locale].statusFailed);
            expect(wrapper!.get('[role="alert"]').text()).toContain(labels[locale].mismatch);
            expect(button(labels[locale].register)!.attributes('disabled')).toBeUndefined();

            const registered = Promise.withResolvers<KnowledgeExtensionHostStatus>();
            mockTauriCommand('knowledge_extension_host_register', () => registered.promise);
            await button(labels[locale].register)!.trigger('click');
            await flushPromises();

            expect(wrapper!.get('[role="alert"]').text()).toContain(labels[locale].mismatch);
            expect(button(labels[locale].busy)!.text()).toBe(labels[locale].busy);
            expect(button(labels[locale].busy)!.attributes('disabled')).toBeDefined();

            registered.resolve(hostStatus({ registeredBrowsers: ['Chrome', 'Edge'] }));
            await flushPromises();

            expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
            expect(wrapper!.text()).toContain(
                locale === 'zh-CN' ? '已注册：Chrome、Edge' : 'Registered: Chrome、Edge'
            );
        });

        it('user keeps the unregister error and gets a retry when the status re-read fails too', async () => {
            setLocale(locale);
            let statusBroken = false;
            let current = hostStatus({ registeredBrowsers: ['Chrome'] });
            mockTauriCommand('knowledge_extension_host_status', () => {
                if (statusBroken) throw new Error('fixture status unavailable');
                return current;
            });
            mockTauriCommand('knowledge_extension_host_unregister', () => {
                throw new Error('os error 5 at line 42');
            });
            await open();

            statusBroken = true;
            await button(labels[locale].unregister)!.trigger('click');
            await flushPromises();

            expect(wrapper!.get('[role="alert"]').text()).toContain(
                labels[locale].unregisterFailed
            );
            expect(wrapper!.text()).toContain(labels[locale].statusFailed);
            expect(button(labels[locale].unregister)!.attributes('disabled')).toBeDefined();

            statusBroken = false;
            current = hostStatus({
                integrity: 'unreadable',
                hostPath: null,
                registeredBrowsers: ['Chrome'],
            });
            await button(labels[locale].retry)!.trigger('click');
            await flushPromises();

            expect(wrapper!.text()).not.toContain(labels[locale].statusFailed);
            expect(wrapper!.get('[role="alert"]').text()).toContain(
                labels[locale].unregisterFailed
            );
            expect(wrapper!.text()).toContain(labels[locale].unreadable);
            expect(button(labels[locale].unregister)!.attributes('disabled')).toBeUndefined();
            expect(button(labels[locale].register)!.attributes('disabled')).toBeDefined();

            const unregistered = Promise.withResolvers<KnowledgeExtensionHostStatus>();
            mockTauriCommand('knowledge_extension_host_unregister', () => unregistered.promise);
            await button(labels[locale].unregister)!.trigger('click');
            await flushPromises();

            expect(wrapper!.get('[role="alert"]').text()).toContain(
                labels[locale].unregisterFailed
            );
            expect(button(labels[locale].unregister)!.attributes('disabled')).toBeDefined();

            unregistered.resolve(hostStatus());
            await flushPromises();

            expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
            expect(wrapper!.text()).toContain(locale === 'zh-CN' ? '未注册' : 'Not registered');
        });
    });

    it('user sees how much the temporary cleanup would release before confirming', async () => {
        await open();

        expect(wrapper!.text()).toContain('清理暂存（1 MB）');
    });

    it('user sees the chunk count and rebuilds only the active index', async () => {
        models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
        const owner = await serveIndex();
        try {
            await open();

            // Nothing validated the on-disk index, so the row says unverified instead of ready.
            expect(wrapper!.text()).toContain('12480 段 · 待验证');
            expect(wrapper!.text()).not.toContain('已就绪');

            button('重建')!.trigger('click');
            await flushPromises();

            expect(getTauriInvokeCalls()).toContainEqual({
                cmd: 'knowledge_index_remove',
                payload: { modelId: 'harrier-0.6b' },
            });
        } finally {
            owner();
        }
    });

    it('user sees the finished index count when the owner completes the build it reported', async () => {
        models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
        mockTauriCommand('knowledge_index_status', () => ({
            present: false,
            chunks: null,
            builtAt: null,
            bytes: 0,
        }));
        let progress: KnowledgeIndexProgress = {
            phase: 'building',
            modelId: 'harrier-0.6b',
            done: 6_240,
            total: 12_480,
        };
        ownerState(progress);
        const owner = await serveIndex();
        try {
            await open();
            expect(wrapper!.text()).toContain('6240 / 12480 段 · 建立中');
            expect(wrapper!.text()).not.toContain('尚未建立');

            progress = { phase: 'ready', modelId: 'harrier-0.6b', done: 12_480, total: 12_480 };
            await pushIndex(progress);
            expect(wrapper!.text()).toContain('12480 段 · 已就绪');

            // A finished task for another model says nothing about the index being shown.
            progress = { phase: 'ready', modelId: 'embedding-gemma', done: 9, total: 9 };
            await pushIndex(progress);
            expect(wrapper!.text()).toContain('尚未建立');
        } finally {
            owner();
        }
    });

    it('user sees a partial on-disk index as built without a chunk count it does not have', async () => {
        models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
        mockTauriCommand('knowledge_index_status', () => ({
            present: true,
            chunks: null,
            builtAt: null,
            bytes: 2048,
        }));
        const owner = await serveIndex();
        try {
            await open();

            expect(wrapper!.text()).toContain('缓存待验证');
            expect(wrapper!.text()).not.toContain('段 ·');
        } finally {
            owner();
        }
    });

    it('user drives the index task of the window that owns it from the index row', async () => {
        models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
        const actions: string[] = [];
        ownerState(ownerTask('building', 'harrier-0.6b', 0));
        const owner = await serveIndex(
            (action) =>
                action === 'pause'
                    ? ownerTask('paused', 'harrier-0.6b', 0)
                    : ownerTask('building', 'harrier-0.6b', 0),
            actions
        );
        try {
            await open();
            expect(actions).toEqual(['poll']);
            expect(wrapper!.text()).toContain('0 / 2 段 · 建立中');

            await button('暂停')!.trigger('click');
            await flushPromises();
            expect(actions).toContain('pause');
            expect(wrapper!.text()).toContain('已暂停');
            expect(button('重建')).toBeDefined();

            await button('继续')!.trigger('click');
            await flushPromises();
            expect(actions).toContain('resume');
            expect(wrapper!.text()).toContain('建立中');
            // Only the two controls moved the task, so the version grew exactly twice.
            expect(indexHeld.revision).toBe(3);
        } finally {
            owner();
        }
    });

    it('user keeps the on-disk index state while no window answers the index request', async () => {
        models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
        releaseIndexOwner();
        wrapper = mount(KnowledgeBaseSection, { attachTo: document.body });
        vi.useFakeTimers();
        try {
            await vi.advanceTimersByTimeAsync(5_000);

            expect(wrapper!.text()).toContain('12480 段 · 待验证');
            expect(button('暂停')).toBeUndefined();
            expect(button('重建')).toBeDefined();
            // An unanswered request gets a way to ask again, not a claim that it applied.
            expect(wrapper!.get('[role="alert"]').text()).toContain('无法连接后台索引任务');
            expect(button('重试')).toBeDefined();
            // Nothing in this window built an index: the row never falls back to a local task.
            expect(knowledgeIndexProgress()).toEqual({
                phase: 'idle',
                modelId: null,
                done: 0,
                total: 0,
            });
        } finally {
            vi.useRealTimers();
        }
    });

    it('user retries the index request nobody answered and the retry clears its error', async () => {
        models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
        releaseIndexOwner();
        wrapper = mount(KnowledgeBaseSection, { attachTo: document.body });
        vi.useFakeTimers();
        try {
            await vi.advanceTimersByTimeAsync(5_000);
            expect(button('重试')).toBeDefined();

            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await serveIndex();
            await button('重试')!.trigger('click');
            await vi.advanceTimersByTimeAsync(0);

            // The retry is a fresh read, so its answer settles the notice it replaced.
            expect(sentControls()).toBe(2);
            expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
            expect(wrapper!.text()).toContain('1 / 2 段 · 建立中');
            owner();
        } finally {
            vi.useRealTimers();
        }
    });

    it('user leaves the row while the status is still loading then no orphan poll is started', async () => {
        const status = Promise.withResolvers<typeof models>();
        mockTauriCommand('knowledge_model_status', () => status.promise);
        wrapper = mount(KnowledgeBaseSection, { attachTo: document.body });
        await flushPromises();
        expect(sentControls()).toBe(0);

        wrapper.unmount();
        wrapper = undefined;
        status.resolve(models.map((model) => ({ ...model })));
        await flushPromises();

        // A destroyed row must not register a listener that nobody will ever release.
        expect(sentControls()).toBe(0);
    });

    it('user presses pause and continue back to back then the row sends one control at a time', async () => {
        models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
        const actions: string[] = [];
        ownerState(ownerTask('building', 'harrier-0.6b', 1));
        const owner = await queueIndexControls(actions, (action) =>
            action === 'pause'
                ? ownerTask('paused', 'harrier-0.6b', 1)
                : ownerTask('building', 'harrier-0.6b', 1)
        );
        try {
            await open();
            expect(actions).toEqual(['poll']);

            await button('暂停')!.trigger('click');
            await flushPromises();
            // The owner moved the task as soon as the control landed, but still owes its answer.
            expect(actions).toEqual(['poll', 'pause']);
            expect(wrapper!.text()).toContain('1 / 2 段 · 已暂停');
            expect(button('继续')!.attributes('disabled')).toBeDefined();
            await button('继续')!.trigger('click');
            await flushPromises();
            // A disabled button cannot put a second request behind the one still in flight.
            expect(actions).toEqual(['poll', 'pause']);
            expect(sentControls()).toBe(2);

            await owner.answer();
            await flushPromises();
            expect(button('继续')!.attributes('disabled')).toBeUndefined();

            await button('继续')!.trigger('click');
            await flushPromises();
            expect(actions).toEqual(['poll', 'pause', 'resume']);
            expect(wrapper!.text()).toContain('1 / 2 段 · 建立中');
            expect(button('暂停')!.attributes('disabled')).toBeDefined();
            await button('暂停')!.trigger('click');
            await flushPromises();
            expect(actions).toEqual(['poll', 'pause', 'resume']);

            await owner.answer();
            await flushPromises();
            expect(wrapper!.text()).toContain('1 / 2 段 · 建立中');
            expect(button('暂停')!.attributes('disabled')).toBeUndefined();
            // Both answers repeated the state already published, so nothing moved a second time.
            expect(indexHeld.revision).toBe(3);
        } finally {
            releaseIndexOwner();
        }
    });

    it.each([
        {
            action: 'pause',
            label: '暂停',
            phase: 'building',
            moved: 'paused',
            movedText: '已暂停',
            newer: 'building',
            newerText: '建立中',
            done: 2,
        },
        {
            action: 'resume',
            label: '继续',
            phase: 'paused',
            moved: 'building',
            movedText: '建立中',
            newer: 'paused',
            newerText: '已暂停',
            done: 1,
        },
    ] as const)(
        'user waits on a $action while the owner publishes something newer then the row keeps the newest',
        async ({ action, label, phase, moved, movedText, newer, newerText, done }) => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            const actions: string[] = [];
            ownerState(ownerTask(phase, 'harrier-0.6b', 1));
            const owner = await queueIndexControls(actions, (one) =>
                one === action
                    ? ownerTask(moved, 'harrier-0.6b', 1)
                    : ownerTask(phase, 'harrier-0.6b', 1)
            );
            try {
                await open();
                await rowButton(label)!.trigger('click');
                await flushPromises();
                expect(wrapper!.text()).toContain(`1 / 2 段 · ${movedText}`);

                // A newer version of the same task arrives before the answer the owner owes.
                await pushIndex(ownerTask(newer, 'harrier-0.6b', done));
                await flushPromises();
                expect(wrapper!.text()).toContain(`${done} / 2 段 · ${newerText}`);

                await owner.answer();
                await flushPromises();
                // The late answer carries an older version, so it settles the wait without rewinding.
                expect(wrapper!.text()).toContain(`${done} / 2 段 · ${newerText}`);
                expect(actions).toEqual(['poll', action]);
                expect(rowButton(label)!.attributes('disabled')).toBeUndefined();
                await rowButton(label)!.trigger('click');
                await flushPromises();
                expect(actions).toEqual(['poll', action, action]);
                // Settle what this case started so nothing rejects after the row is gone.
                await owner.answer();
                await flushPromises();
            } finally {
                releaseIndexOwner();
            }
        }
    );

    describe('given the index row reports what its own requests answered', () => {
        it('user opens the index row when an idle owner answers then the cache shows right away', async () => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            const owner = await serveIndex();
            try {
                await open();

                // The row is right without waiting for anything, so no timeout can stand in for it.
                expect(sentControls()).toBe(1);
                expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
                expect(wrapper!.text()).toContain('12480 段 · 待验证');
                expect(button('暂停')).toBeUndefined();
            } finally {
                owner();
            }
        });

        it('user reads the index row when the owner task belongs to another model then no task shows', async () => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            ownerState(ownerTask('building', 'embedding-gemma', 1));
            const owner = await serveIndex();
            try {
                await open();

                // A build for another model is not this model's progress, so the cache stays shown.
                expect(wrapper!.text()).not.toContain('建立中');
                expect(wrapper!.text()).toContain('12480 段 · 待验证');
                expect(button('暂停')).toBeUndefined();
                expect(button('继续')).toBeUndefined();
            } finally {
                owner();
            }
        });

        it('user pauses the index while removing a model then no control leaves until it finishes', async () => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            const status = Promise.withResolvers<KnowledgeModelStatus[]>();
            const removal = Promise.withResolvers<void>();
            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await serveIndex();
            mockTauriCommand('knowledge_model_status', () => status.promise);
            try {
                wrapper = mount(KnowledgeBaseSection, { attachTo: document.body });
                await flushPromises();
                // The opening poll waits for the model list it is read together with.
                expect(sentControls()).toBe(0);
                status.resolve(structuredClone(models));
                await flushPromises();
                expect(sentControls()).toBe(1);

                mockTauriCommand('knowledge_model_remove', () => removal.promise);
                await button('移除')!.trigger('click');
                await flushPromises();
                expect(button('暂停')!.attributes('disabled')).toBeDefined();
                await button('暂停')!.trigger('click');
                await flushPromises();
                expect(sentControls()).toBe(1);

                removal.resolve();
                status.resolve(structuredClone(models));
                await flushPromises();
                expect(sentControls()).toBe(2);
            } finally {
                owner();
            }
        });

        it('user retries a poll that got no answer then the retry asks again instead of pausing', async () => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            const control = Promise.withResolvers<KnowledgeModelStatus[]>();
            mockTauriCommand('knowledge_model_status', () => control.promise);
            releaseIndexOwner();
            wrapper = mount(KnowledgeBaseSection, { attachTo: document.body });
            vi.useFakeTimers();
            control.resolve(structuredClone(models));
            await vi.advanceTimersByTimeAsync(5_000);
            expect(sentControls()).toBe(1);
            expect(button('重试')).toBeDefined();

            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await serveIndex();
            await button('重试')!.trigger('click');
            await vi.advanceTimersByTimeAsync(0);

            // A failed poll is retried by asking again; the row never invents a pause request.
            expect(sentControls()).toBe(2);
            expect(wrapper!.text()).toContain('1 / 2 段 · 建立中');
            expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
            owner();
        });

        it('user closes the row while a control waits for its answer then a late answer changes nothing', async () => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            const actions: string[] = [];
            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await queueIndexControls(actions, (action) =>
                action === 'pause' ? ownerTask('paused', 'harrier-0.6b', 1) : null
            );
            wrapper = mount(KnowledgeBaseSection, { attachTo: document.body });
            await flushPromises();
            expect(wrapper!.text()).toContain('1 / 2 段 · 建立中');

            await button('暂停')!.trigger('click');
            await flushPromises();
            // The control landed, so the owner froze the one answer it will ever send for it.
            expect(actions).toEqual(['poll', 'pause']);
            expect(sentControls()).toBe(2);

            wrapper.unmount();
            wrapper = undefined;
            await owner.deliver();
            await pushIndex(ownerTask('paused', 'harrier-0.6b', 1));
            await flushPromises();

            // Nothing is left subscribed, so neither the answer nor a push reaches a gone row.
            expect(document.body.textContent).not.toContain('已暂停');

            // A reopened row is served by its own request; the abandoned answer cannot restyle it.
            const reopened = await open();
            expect(sentControls()).toBe(3);
            expect(reopened.text()).toContain('1 / 2 段 · 已暂停');
            await owner.deliver();
            await flushPromises();
            expect(reopened.text()).toContain('1 / 2 段 · 已暂停');
            expect(actions).toEqual(['poll', 'pause', 'poll']);
            releaseIndexOwner();
        });

        it.each(['building', 'paused', 'failed', 'ready'] as const)(
            'user reads the index row when the owner task of another model is in phase %s then no control of it is offered',
            async (phase) => {
                models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
                ownerState(ownerTask(phase, 'embedding-gemma', 1));
                const owner = await serveIndex();
                try {
                    await open();

                    // Another model's task never drives this row, so its own state stays shown.
                    expect(wrapper!.text()).toContain('12480 段 · 待验证');
                    expect(button('暂停')).toBeUndefined();
                    expect(button('继续')).toBeUndefined();
                    expect(button('重试')).toBeUndefined();
                } finally {
                    owner();
                }
            }
        );

        it('user opens the section when no installed model is active then the index row offers nothing', async () => {
            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await serveIndex();
            try {
                await open();

                expect(wrapper!.text()).toContain('选择一个已安装的模型即可启用语义搜索。');
                expect(button('重建')).toBeUndefined();
                expect(button('暂停')).toBeUndefined();
                // Nothing local is consulted as a stand-in for the owner task.
                expect(knowledgeIndexProgress()).toEqual({
                    phase: 'idle',
                    modelId: null,
                    done: 0,
                    total: 0,
                });
            } finally {
                owner();
            }
        });

        it('user retries the index row when a pause was answered but a later poll was not then the retry asks again', async () => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            const actions: string[] = [];
            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await serveIndex(
                (action) =>
                    action === 'pause'
                        ? ownerTask('paused', 'harrier-0.6b', 1)
                        : ownerTask('building', 'harrier-0.6b', 1),
                actions
            );
            vi.useFakeTimers();
            try {
                wrapper = mount(KnowledgeBaseSection, { attachTo: document.body });
                await vi.advanceTimersByTimeAsync(0);
                await button('暂停')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                expect(wrapper!.text()).toContain('1 / 2 段 · 已暂停');
                expect(wrapper!.find('[role="alert"]').exists()).toBe(false);

                // The owner stops serving, so the read that follows a rebuild gets no answer.
                owner();
                await button('重建')!.trigger('click');
                await vi.advanceTimersByTimeAsync(5_000);
                expect(wrapper!.get('[role="alert"]').text()).toContain('无法连接后台索引任务');

                const sent = sentControls();
                await alertButton('重试')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                // A failed poll is retried by asking again; the row never replays the pause it got.
                expect(sentControls()).toBe(sent + 1);
                expect(sentActions()).toEqual(['poll', 'pause', 'poll', 'poll']);
                expect(actions).toEqual(['poll', 'pause']);
                expect(wrapper!.text()).toContain('1 / 2 段 · 已暂停');
            } finally {
                vi.useRealTimers();
                releaseIndexOwner();
            }
        });

        it('user retries the index row when a pause went unanswered and the task has moved on then the retry re-reads the state', async () => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            const actions: string[] = [];
            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await recordControls(actions);
            vi.useFakeTimers();
            try {
                wrapper = mount(KnowledgeBaseSection, { attachTo: document.body });
                await vi.advanceTimersByTimeAsync(0);
                await button('暂停')!.trigger('click');
                await vi.advanceTimersByTimeAsync(5_000);
                expect(wrapper!.get('[role="alert"]').text()).toContain('无法连接后台索引任务');

                // The task moved on its own, which the row learns only from a notification.
                await pushIndex(ownerTask('paused', 'harrier-0.6b', 1));
                await vi.advanceTimersByTimeAsync(0);
                expect(wrapper!.text()).toContain('1 / 2 段 · 已暂停');

                await alertButton('重试')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                // Replaying a pause the task no longer offers would be wrong.
                expect(actions).toEqual(['poll', 'pause', 'poll']);
                expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
            } finally {
                vi.useRealTimers();
                owner();
            }
        });

        it('user finishes a control after an unanswered poll then that older failure raises no notice', async () => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            const actions: string[] = [];
            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const serving = await serveIndex(undefined, actions);
            vi.useFakeTimers();
            try {
                wrapper = mount(KnowledgeBaseSection, { attachTo: document.body });
                await vi.advanceTimersByTimeAsync(0);
                expect(wrapper!.text()).toContain('1 / 2 段 · 建立中');

                // The owner is away for the read a rebuild asks for, then back for the control.
                serving();
                await button('重建')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                await serveIndex(
                    (action) =>
                        action === 'pause'
                            ? ownerTask('paused', 'harrier-0.6b', 1)
                            : ownerTask('building', 'harrier-0.6b', 1),
                    actions
                );
                await button('暂停')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                expect(actions).toEqual(['poll', 'pause']);
                expect(wrapper!.text()).toContain('1 / 2 段 · 已暂停');

                // The older read gives up last, and its failure belongs to a superseded intent.
                await vi.advanceTimersByTimeAsync(5_000);
                expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
                expect(sentActions()).toEqual(['poll', 'poll', 'pause']);
            } finally {
                vi.useRealTimers();
                releaseIndexOwner();
            }
        });

        it('user sees a model failure when the index answers afterwards then the index result does not rewrite it', async () => {
            models = models.map((model) => ({
                ...model,
                installed: model.id === 'embedding-gemma' ? true : model.installed,
                active: model.id === 'embedding-gemma',
            }));
            mockTauriCommand('knowledge_model_select', () => {
                throw new Error('knowledge_model_enable_failed');
            });
            await open();
            await button('启用')!.trigger('click');
            await flushPromises();
            expect(wrapper!.get('[role="alert"]').text()).toContain('启用失败，请重试。');

            await pushIndex(ownerTask('building', 'embedding-gemma', 1));
            await flushPromises();
            // The two notices belong to different operations.
            expect(wrapper!.get('[role="alert"]').text()).toContain('启用失败，请重试。');
            expect(wrapper!.text()).toContain('1 / 2 段 · 建立中');
        });

        it('user presses the index retry while a model operation is running then no control leaves the row', async () => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            const removal = Promise.withResolvers<void>();
            mockTauriCommand('knowledge_model_remove', () => removal.promise);
            await open();
            const sent = sentControls();
            releaseIndexOwner();
            vi.useFakeTimers();
            try {
                await button('重建')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                await vi.advanceTimersByTimeAsync(5_000);
                expect(button('重试')).toBeDefined();

                await button('移除')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                expect(button('重试')!.attributes('disabled')).toBeDefined();
                await button('重试')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                expect(sentControls()).toBe(sent + 1);
                // A press that cannot leave must not spend the failure it was there for.
                expect(wrapper!.find('[role="alert"]').exists()).toBe(true);
            } finally {
                vi.useRealTimers();
                removal.resolve();
                await flushPromises();
            }
        });

        it.each([
            { action: 'pause', label: '暂停', phase: 'building' },
            { action: 'resume', label: '继续', phase: 'paused' },
            { action: 'resume', label: '重试', phase: 'failed' },
        ] as const)(
            'user reads the status again after a $action went unanswered then the notice stays',
            async ({ action, label, phase }) => {
                models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
                mockTauriCommand('knowledge_extension_host_status', () => damaged('mismatch'));
                ownerState(ownerTask(phase, 'harrier-0.6b', 1));
                await open();
                const sent = sentControls();
                releaseIndexOwner();
                vi.useFakeTimers();
                try {
                    await rowButton(label)!.trigger('click');
                    await vi.advanceTimersByTimeAsync(2_000);
                    expect(wrapper!.find('[role="alert"]').exists()).toBe(true);
                    expect(sentActions().at(-1)).toBe(action);

                    await serveIndex();
                    await button('刷新状态')!.trigger('click');
                    await vi.advanceTimersByTimeAsync(0);

                    // A read that came back proves the read, not the control the user is still owed.
                    expect(sentControls()).toBe(sent + 2);
                    expect(wrapper!.find('[role="alert"]').exists()).toBe(true);
                    expect(alertButton('重试')).toBeDefined();
                    expect(sentActions().at(-1)).toBe('poll');
                } finally {
                    releaseIndexOwner();
                    vi.useRealTimers();
                }
            }
        );

        it.each([
            { action: 'pause', label: '暂停', phase: 'building' },
            { action: 'resume', label: '继续', phase: 'paused' },
            { action: 'resume', label: '重试', phase: 'failed' },
        ] as const)(
            'user reads the status again and that read fails too then the retry repeats the $action',
            async ({ action, label, phase }) => {
                models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
                mockTauriCommand('knowledge_extension_host_status', () => damaged('mismatch'));
                const actions: string[] = [];
                let read = false;
                ownerState(ownerTask(phase, 'harrier-0.6b', 1));
                releaseIndexOwner();
                const owner = await listen<KnowledgeIndexControlEvent>(
                    'knowledge-index:control',
                    (event) => {
                        actions.push(event.payload.action);
                        // Only the opening read is answered, so every later request hits its deadline.
                        if (read || event.payload.action !== 'poll') return;
                        read = true;
                        void emit('knowledge-index:ack', {
                            requestId: event.payload.requestId,
                            ...indexHeld,
                        }).catch(() => undefined);
                    }
                );
                await open();
                vi.useFakeTimers();
                try {
                    await rowButton(label)!.trigger('click');
                    await vi.advanceTimersByTimeAsync(2_000);
                    await button('刷新状态')!.trigger('click');
                    await vi.advanceTimersByTimeAsync(2_000);
                    expect(actions).toEqual(['poll', action, 'poll']);
                    expect(wrapper!.find('[role="alert"]').exists()).toBe(true);

                    await alertButton('重试')!.trigger('click');
                    await vi.advanceTimersByTimeAsync(0);
                    // A failed read keeps the control's own attribution instead of overwriting it.
                    expect(actions).toEqual(['poll', action, 'poll', action]);
                } finally {
                    owner();
                    vi.useRealTimers();
                }
            }
        );

        it('user reads the status again and the owner reports the version it already had then the pause is still replayed', async () => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            mockTauriCommand('knowledge_extension_host_status', () => damaged('mismatch'));
            const actions: string[] = [];
            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await recordControls(actions);
            vi.useFakeTimers();
            try {
                wrapper = mount(KnowledgeBaseSection, { attachTo: document.body });
                await vi.advanceTimersByTimeAsync(0);
                await rowButton('暂停')!.trigger('click');
                await vi.advanceTimersByTimeAsync(2_000);
                expect(wrapper!.find('[role="alert"]').exists()).toBe(true);

                // The read is answered with the version the owner already had, so nothing is newer.
                await button('刷新状态')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                expect(indexHeld.revision).toBe(1);
                expect(wrapper!.find('[role="alert"]').exists()).toBe(true);

                await alertButton('重试')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                // A read that revealed no new version leaves the owed control exactly where it was.
                expect(actions).toEqual(['poll', 'pause', 'poll', 'pause']);
            } finally {
                owner();
                vi.useRealTimers();
            }
        });

        it.each([
            {
                action: 'pause',
                label: '暂停',
                phase: 'building',
                moved: 'paused',
                movedLabel: '继续',
            },
            {
                action: 'resume',
                label: '继续',
                phase: 'paused',
                moved: 'building',
                movedLabel: '暂停',
            },
        ] as const)(
            'user retries a timed out $action with nothing else changed then it is asked again',
            async ({ action, label, phase, moved, movedLabel }) => {
                models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
                const actions: string[] = [];
                const phaseText = phase === 'building' ? '建立中' : '已暂停';
                const movedText = moved === 'building' ? '建立中' : '已暂停';
                let presses = 0;
                ownerState(ownerTask(phase, 'harrier-0.6b', 1));
                const owner = await queueIndexControls(actions, (requested) => {
                    if (requested !== action) return null;
                    presses += 1;
                    // The first press never reached the task, so nothing moved before the retry.
                    return presses === 1 ? null : ownerTask(moved, 'harrier-0.6b', 1);
                });
                await open();
                vi.useFakeTimers();
                try {
                    await rowButton(label)!.trigger('click');
                    await vi.advanceTimersByTimeAsync(2_000);
                    expect(wrapper!.find('[role="alert"]').exists()).toBe(true);
                    expect(wrapper!.text()).toContain(`1 / 2 段 · ${phaseText}`);

                    await alertButton('重试')!.trigger('click');
                    await vi.advanceTimersByTimeAsync(0);
                    // Nothing about the task changed, so the retry is the same intent asked again.
                    expect(actions).toEqual(['poll', action, action]);
                    expect(sentControls()).toBe(3);
                    // The retry moved the task the moment it arrived, and that answer is still owed.
                    expect(wrapper!.text()).toContain(`1 / 2 段 · ${movedText}`);
                    expect(rowButton(movedLabel)!.attributes('disabled')).toBeDefined();

                    // The answer to the spent request is an older version, so it changes nothing.
                    await owner.answer();
                    await vi.advanceTimersByTimeAsync(0);
                    expect(rowButton(movedLabel)!.attributes('disabled')).toBeDefined();
                    expect(sentControls()).toBe(3);

                    await owner.answer();
                    await vi.advanceTimersByTimeAsync(0);
                    expect(rowButton(movedLabel)!.attributes('disabled')).toBeUndefined();
                    expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
                    expect(wrapper!.text()).toContain(`1 / 2 段 · ${movedText}`);
                    expect(indexHeld.revision).toBe(2);
                } finally {
                    releaseIndexOwner();
                    vi.useRealTimers();
                }
            }
        );

        it.each([
            {
                name: 'different counts',
                action: 'pause',
                label: '暂停',
                phase: 'building',
                moved: ownerTask('building', 'harrier-0.6b', 2),
            },
            {
                name: 'the same counts',
                action: 'pause',
                label: '暂停',
                phase: 'building',
                moved: ownerTask('building', 'harrier-0.6b', 1),
            },
            {
                name: 'different counts',
                action: 'resume',
                label: '继续',
                phase: 'paused',
                moved: ownerTask('paused', 'harrier-0.6b', 2),
            },
            {
                name: 'the same counts',
                action: 'resume',
                label: '继续',
                phase: 'paused',
                moved: ownerTask('paused', 'harrier-0.6b', 1),
            },
        ] as const)(
            'user retries a spent $action after the task moved on with $name then a read leaves',
            async ({ action, label, phase, moved }) => {
                models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
                const actions: string[] = [];
                ownerState(ownerTask(phase, 'harrier-0.6b', 1));
                const owner = await recordControls(actions);
                await open();
                vi.useFakeTimers();
                try {
                    await rowButton(label)!.trigger('click');
                    await vi.advanceTimersByTimeAsync(2_000);
                    await pushIndex(moved);
                    await vi.advanceTimersByTimeAsync(0);
                    expect(wrapper!.find('[role="alert"]').exists()).toBe(true);

                    await alertButton('重试')!.trigger('click');
                    await vi.advanceTimersByTimeAsync(0);
                    // The task moved, so the spent control is not re-asked; a fresh read is owed.
                    expect(actions).toEqual(['poll', action, 'poll']);
                } finally {
                    owner();
                    vi.useRealTimers();
                }
            }
        );

        it('user retries a pause that timed out while the task went round then only a read leaves', async () => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            const actions: string[] = [];
            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await recordControls(actions);
            await open();
            vi.useFakeTimers();
            try {
                await button('暂停')!.trigger('click');
                await vi.advanceTimersByTimeAsync(1_000);
                await pushIndex(ownerTask('ready', 'harrier-0.6b', 2));
                await vi.advanceTimersByTimeAsync(0);
                await pushIndex(ownerTask('building', 'harrier-0.6b', 1));
                await vi.advanceTimersByTimeAsync(1_000);
                expect(actions).toEqual(['poll', 'pause']);

                await alertButton('重试')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                // The failure belongs to what the control started on, not to the latest round.
                expect(actions).toEqual(['poll', 'pause', 'poll']);
            } finally {
                owner();
                vi.useRealTimers();
            }
        });

        it('user waits on a pause while another model reports progress then the notice keeps its own task', async () => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            const actions: string[] = [];
            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await recordControls(actions);
            await open();
            vi.useFakeTimers();
            try {
                await rowButton('暂停')!.trigger('click');
                await vi.advanceTimersByTimeAsync(500);
                // Another model reports, then this one reports again, all before the deadline.
                await pushIndex(ownerTask('building', 'embedding-gemma', 1));
                await vi.advanceTimersByTimeAsync(0);
                await pushIndex(ownerTask('building', 'harrier-0.6b', 1));
                await vi.advanceTimersByTimeAsync(1_500);
                expect(actions).toEqual(['poll', 'pause']);

                await alertButton('重试')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                // The notice belongs to the task the press started on, and that version is gone.
                expect(actions).toEqual(['poll', 'pause', 'poll']);
                expect(sentActions().at(-1)).toBe('poll');
            } finally {
                owner();
                vi.useRealTimers();
            }
        });

        it('user enables a model that fails while a pause is owed then both notices stay and only a read follows', async () => {
            models = models.map((model) => ({
                ...model,
                installed: model.id === 'embedding-gemma' ? true : model.installed,
                active: model.id === 'harrier-0.6b',
            }));
            mockTauriCommand('knowledge_model_select', () => {
                throw new Error('knowledge_model_enable_failed');
            });
            const actions: string[] = [];
            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await recordControls(actions);
            await open();
            vi.useFakeTimers();
            try {
                await rowButton('暂停')!.trigger('click');
                await vi.advanceTimersByTimeAsync(2_000);
                expect(wrapper!.get('[role="alert"]').text()).toContain('无法连接后台索引任务');

                await button('启用')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                // Two operations failed, and neither notice is allowed to erase the other.
                expect(wrapper!.get('[role="alert"]').text()).toContain('启用失败，请重试。');
                expect(wrapper!.get('[role="alert"]').text()).toContain('无法连接后台索引任务');
                expect(enabledModel()).toContain('Harrier 0.6B');
                // A failed enable leaves the owner task exactly where it was.
                expect(indexHeld).toEqual({
                    ownerId: OWNER,
                    revision: 1,
                    progress: ownerTask('building', 'harrier-0.6b', 1),
                });

                await alertButton('重试')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                // Starting a model operation spends the open control, so the retry only reads.
                expect(actions).toEqual(['poll', 'pause', 'poll', 'poll']);
            } finally {
                owner();
                vi.useRealTimers();
            }
        });

        it('user rebuilds the index while a pause is owed and the rebuild fails then only a read follows', async () => {
            models = models.map((model) => ({ ...model, active: model.id === 'harrier-0.6b' }));
            mockTauriCommand('knowledge_index_remove', () => {
                throw new Error('knowledge_native_host_busy');
            });
            const actions: string[] = [];
            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await recordControls(actions);
            await open();
            vi.useFakeTimers();
            try {
                await rowButton('暂停')!.trigger('click');
                await vi.advanceTimersByTimeAsync(2_000);
                await button('重建')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                expect(wrapper!.get('[role="alert"]').text()).toContain('重建失败，请重试。');
                expect(wrapper!.get('[role="alert"]').text()).toContain('无法连接后台索引任务');
                // Nothing published a newer state, so the rebuild itself is what spent the pause.
                expect(indexHeld.revision).toBe(1);

                await alertButton('重试')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                expect(actions).toEqual(['poll', 'pause', 'poll', 'poll']);
            } finally {
                owner();
                vi.useRealTimers();
            }
        });

        it('user only re-reads the status while another window enables models then a switch back still spends the pause', async () => {
            models = models.map((model) => ({ ...model, installed: true }));
            const actions: string[] = [];
            let external = 'harrier-0.6b';
            mockTauriCommand('knowledge_model_status', () =>
                models.map((model) => ({ ...model, active: model.id === external }))
            );
            mockTauriCommand('knowledge_extension_host_status', () => damaged('mismatch'));
            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await recordControls(actions);
            await open();
            vi.useFakeTimers();
            try {
                await rowButton('暂停')!.trigger('click');
                await vi.advanceTimersByTimeAsync(2_000);
                expect(actions).toEqual(['poll', 'pause']);
                expect(enabledModel()).toContain('Harrier 0.6B');

                external = 'embedding-gemma';
                await button('刷新状态')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                expect(enabledModel()).toContain('EmbeddingGemma 270M');

                external = 'harrier-0.6b';
                await button('刷新状态')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                expect(enabledModel()).toContain('Harrier 0.6B');

                await alertButton('重试')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                // A model that came and went is another task, with nothing published to show it.
                expect(actions).toEqual(['poll', 'pause', 'poll', 'poll', 'poll']);
                expect(indexHeld).toEqual({
                    ownerId: OWNER,
                    revision: 1,
                    progress: ownerTask('building', 'harrier-0.6b', 1),
                });
                expect(getTauriInvokeCalls('knowledge_model_select')).toHaveLength(0);
                expect(getTauriInvokeCalls('knowledge_index_remove')).toHaveLength(0);
            } finally {
                owner();
                vi.useRealTimers();
            }
        });

        it('user retries a pause that failed across two model switches then only a read leaves', async () => {
            models = models.map((model) => ({
                ...model,
                installed: model.id === 'embedding-gemma' ? true : model.installed,
                active: model.id === 'harrier-0.6b',
            }));
            const actions: string[] = [];
            ownerState(ownerTask('building', 'harrier-0.6b', 1));
            const owner = await recordControls(actions);
            await open();
            vi.useFakeTimers();
            try {
                await rowButton('暂停')!.trigger('click');
                await vi.advanceTimersByTimeAsync(2_000);
                expect(actions).toEqual(['poll', 'pause']);
                expect(enabledModel()).toContain('Harrier 0.6B');

                await button('启用')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                expect(enabledModel()).toContain('EmbeddingGemma 270M');
                await button('启用')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                expect(enabledModel()).toContain('Harrier 0.6B');
                expect(
                    getTauriInvokeCalls('knowledge_model_select').map(
                        (call) => (call.payload as { id: string }).id
                    )
                ).toEqual(['embedding-gemma', 'harrier-0.6b']);

                await alertButton('重试')!.trigger('click');
                await vi.advanceTimersByTimeAsync(0);
                // Back at the same model and phase is not the same task the control started on.
                expect(actions.filter((action) => action === 'pause')).toEqual(['pause']);
                expect(actions.at(-1)).toBe('poll');
            } finally {
                owner();
                vi.useRealTimers();
            }
        });
    });
});
