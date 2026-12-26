<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<template>
    <iframe
        ref="frameRef"
        class="mx-auto block w-full max-w-2xl min-w-0 border-0 bg-transparent"
        :srcdoc="nativeDocument ? undefined : srcdoc"
        :src="nativeDocument?.url"
        sandbox="allow-scripts"
        referrerpolicy="no-referrer"
        :title="title || t('visualReply.frame.title')"
        :style="{ height: `${height}px` }"
        :data-ready="ready"
        data-testid="visual-reply-frame"
    />
</template>

<script setup lang="ts">
    import { onBeforeMount, onMounted, onUnmounted, ref, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { useAlert } from '@/composables/useAlert';
    import { t } from '@/i18n';
    import {
        isVisualReplyBridgeMessage,
        type VisualReplyBridgeMessage,
    } from '@/utils/visualReply/iframe';
    import {
        createVisualReplyThemeSnapshot,
        normalizeVisualReplyThemeSnapshot,
        VISUAL_REPLY_THEME_CHANGE_EVENT,
        type VisualReplyThemeSnapshot,
    } from '@/utils/visualReply/theme';

    const props = defineProps<{
        source: string;
        createSrcdoc: (source: string, nonce: string, theme: VisualReplyThemeSnapshot) => string;
        title?: string;
        themeSource?: {
            read: () => VisualReplyThemeSnapshot;
            subscribe: (changed: () => void) => () => void;
        };
        nativeDocument?: {
            url: string;
            nonce: string;
            request: (message: unknown) => Promise<unknown>;
            subscribe?: (listener: (message: unknown) => void) => Promise<() => void>;
        };
    }>();

    const emit = defineEmits<{
        ready: [];
        error: [message: string];
        resize: [height: number];
        dispose: [];
    }>();

    const frameRef = ref<HTMLIFrameElement | null>(null);
    const alert = useAlert();
    const height = ref(220);
    const srcdoc = ref('');
    const hasError = ref(false);
    const ready = ref(false);
    let nonce = '';
    let theme: VisualReplyThemeSnapshot = {};
    let disposed = false;
    let pendingRequests = 0;
    let stopTheme: (() => void) | undefined;
    let stopNative: (() => void) | undefined;
    let subscriptionEpoch = 0;

    function readTheme(): VisualReplyThemeSnapshot {
        return (
            props.themeSource?.read() ??
            normalizeVisualReplyThemeSnapshot(createVisualReplyThemeSnapshot())
        );
    }

    function loadDocument(createDocument: typeof props.createSrcdoc): void {
        stopNative?.();
        stopNative = undefined;
        subscriptionEpoch++;
        nonce = props.nativeDocument?.nonce ?? crypto.randomUUID();
        ready.value = false;
        hasError.value = false;
        try {
            theme = readTheme();
            if (props.nativeDocument) {
                srcdoc.value = '';
                const identity = subscriptionEpoch;
                const targetNonce = nonce;
                void props.nativeDocument
                    .subscribe?.((message) => {
                        if (!disposed && identity === subscriptionEpoch && targetNonce === nonce)
                            frameRef.value?.contentWindow?.postMessage(message, '*');
                    })
                    .then((stop) => {
                        if (disposed || identity !== subscriptionEpoch) stop();
                        else stopNative = stop;
                    })
                    .catch(() => {
                        if (!disposed && identity === subscriptionEpoch) reportError();
                    });
                return;
            }
            srcdoc.value = createDocument(props.source, nonce, theme);
        } catch (error) {
            srcdoc.value = '';
            reportError(getContractErrorCode(error));
        }
    }

    function getContractErrorCode(error: unknown): string | undefined {
        if (!error || typeof error !== 'object' || !('name' in error) || !('code' in error))
            return undefined;
        if ((error as { name?: unknown }).name !== 'MiniappContractError') return undefined;
        const code = (error as { code?: unknown }).code;
        return typeof code === 'string' ? code : undefined;
    }

    function reportError(code = 'VISUAL_REPLY_FAILED'): void {
        if (hasError.value) return;
        hasError.value = true;
        log.warn('[VisualReplyFrame] Interactive content failed');
        alert.error(t('visualReply.frame.failed'));
        emit('error', code);
    }

    function handleMessage(event: MessageEvent<unknown>): void {
        if (event.source !== frameRef.value?.contentWindow) return;
        if (props.nativeDocument && event.data && typeof event.data === 'object') {
            const message = event.data as Record<string, unknown>;
            if (
                message.channel === 'touchai-miniapp' &&
                message.nonce === nonce &&
                message.type === 'request'
            ) {
                if (pendingRequests >= 32 || disposed) return;
                const identity = nonce;
                const target = frameRef.value.contentWindow;
                pendingRequests++;
                void props.nativeDocument
                    .request(message)
                    .then((response) => {
                        if (
                            !disposed &&
                            nonce === identity &&
                            target === frameRef.value?.contentWindow
                        )
                            target?.postMessage(response, '*');
                    })
                    .catch(() => {
                        if (!disposed && nonce === identity) reportError();
                    })
                    .finally(() => {
                        pendingRequests--;
                    });
                return;
            }
        }
        if (!isVisualReplyBridgeMessage(event.data) || event.data.nonce !== nonce) return;

        const message = event.data as VisualReplyBridgeMessage;
        if (message.type === 'ready') {
            if (ready.value) return;
            ready.value = true;
            emit('ready');
            postTheme();
        } else if (message.type === 'resize') {
            const nextHeight = Math.max(120, Math.min(900, Math.ceil(message.value)));
            height.value = nextHeight;
            emit('resize', nextHeight);
        } else if (message.type === 'error') {
            reportError();
        }
    }

    function postTheme(): void {
        if (!ready.value || !frameRef.value?.contentWindow) return;
        frameRef.value.contentWindow.postMessage(
            { channel: 'touchai-visual-reply', nonce, type: 'theme', value: theme },
            '*'
        );
    }

    function handleThemeChange(): void {
        if (disposed) return;
        try {
            theme = readTheme();
            postTheme();
        } catch {
            reportError();
        }
    }

    function subscribeTheme(): void {
        stopTheme?.();
        if (props.themeSource) stopTheme = props.themeSource.subscribe(handleThemeChange);
        else {
            window.addEventListener(VISUAL_REPLY_THEME_CHANGE_EVENT, handleThemeChange);
            stopTheme = () =>
                window.removeEventListener(VISUAL_REPLY_THEME_CHANGE_EVENT, handleThemeChange);
        }
    }

    watch(
        () => props.themeSource,
        () => {
            subscribeTheme();
            handleThemeChange();
        }
    );

    watch(
        () => [props.source, props.nativeDocument],
        () => loadDocument(props.createSrcdoc)
    );

    // The first navigation must already have content when the iframe is inserted.
    onBeforeMount(() => loadDocument(props.createSrcdoc));

    onMounted(() => {
        window.addEventListener('message', handleMessage);
        subscribeTheme();
    });

    onUnmounted(() => {
        disposed = true;
        window.removeEventListener('message', handleMessage);
        stopTheme?.();
        stopNative?.();
        subscriptionEpoch++;
        emit('dispose');
    });
</script>

<style scoped>
    iframe {
        transition: height var(--duration-fast) var(--ease-smooth-out);
    }
</style>
