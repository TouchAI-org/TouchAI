<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3. -->
<script setup lang="ts">
    import { Button } from '@components/ui/button';
    import equal from 'fast-deep-equal';
    import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { useMiniappsApi } from '@/app/api/miniapps';
    import { AppEvent } from '@/app/api/miniapps';
    import { type MiniappAttachment } from '@/app/api/miniapps';
    import { miniappThemeSource } from '@/components/miniapps/runtimeTheme';
    import { t } from '@/i18n';
    import type { MiniappHistoryPart } from '@/types/miniapp/conversation';

    import VisualReplyFrame from './VisualReplyFrame.vue';
    const {
        events: eventService,
        reconcileMiniappResults,
        requestMiniappConversation,
        miniappRuntime,
    } = useMiniappsApi();

    const props = defineProps<{ part: MiniappHistoryPart }>();
    const view = shallowRef<MiniappAttachment | null>(null);
    const busy = ref(false);
    const failure = ref('');
    let epoch = 0;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const nativeDocument = computed(() => {
        const current = view.value;
        return current
            ? {
                  url: current.url,
                  nonce: current.nonce,
                  subscribe: (listener: (message: unknown) => void) =>
                      miniappRuntime.subscribeConfiguration(current, listener),
                  request: (message: unknown) =>
                      requestMiniappConversation(
                          props.part.partId,
                          props.part.reference!,
                          current,
                          message
                      ),
              }
            : undefined;
    });
    const noDocument = () => '';
    const failureMessage = computed(() =>
        t(
            failure.value === 'APP_DISABLED'
                ? 'settings.miniapps.runtime.disabled'
                : failure.value === 'RUNTIME_UNSUPPORTED'
                  ? 'settings.miniapps.runtime.unsupported'
                  : 'miniapp.conversation.unavailable'
        )
    );

    async function release(current: MiniappAttachment) {
        try {
            await miniappRuntime.detach(current.nonce);
        } catch (error) {
            log.warn('[Miniapp] Failed to release conversation view', error);
        }
    }
    function close() {
        epoch++;
        const current = view.value;
        view.value = null;
        busy.value = false;
        unlisten?.();
        unlisten = undefined;
        if (current) void release(current);
    }
    async function open() {
        if (disposed || busy.value || view.value || !props.part.reference) return;
        const current = ++epoch;
        const part = props.part;
        busy.value = true;
        failure.value = '';
        try {
            const stop = await eventService.on(AppEvent.MINIAPP_REVOKED, (appId) => {
                if (appId === part.reference?.appId) {
                    close();
                    failure.value = 'APP_DISABLED';
                }
            });
            if (disposed || current !== epoch) {
                stop();
                return;
            }
            unlisten = stop;
            const stopInstance = await eventService.on(
                AppEvent.MINIAPP_INSTANCE_STOPPED,
                (target) => {
                    if (
                        target.appId === part.reference?.appId &&
                        target.instanceId === part.reference.instanceId
                    ) {
                        close();
                        failure.value = 'INSTANCE_PAUSED';
                    }
                }
            );
            if (disposed || current !== epoch) {
                stopInstance();
                return;
            }
            unlisten = () => {
                stop();
                stopInstance();
            };
            const attached = await miniappRuntime.attachConversation(
                part.partId,
                part.reference!,
                miniappThemeSource.read()
            );
            try {
                await reconcileMiniappResults(part.partId, part.reference!);
            } catch (error) {
                await release(attached);
                throw error;
            }
            if (disposed || current !== epoch) {
                await release(attached);
                return;
            }
            view.value = attached;
        } catch (error) {
            if (!disposed && current === epoch) {
                failure.value = typeof error === 'string' ? error : 'UNAVAILABLE';
                unlisten?.();
                unlisten = undefined;
            }
        } finally {
            if (!disposed && current === epoch) busy.value = false;
        }
    }
    watch(
        () => props.part,
        (next, previous) => {
            if (next.partId === previous.partId && equal(next.reference, previous.reference))
                return;
            close();
            failure.value = '';
        }
    );
    onBeforeUnmount(() => {
        disposed = true;
        close();
    });
</script>

<template>
    <section
        class="space-y-3 rounded-card border border-border-subtle bg-surface-raised p-4"
        data-testid="miniapp-conversation"
    >
        <div class="flex items-center justify-between gap-3">
            <p class="text-sm font-medium text-text-primary">
                {{ part.reference?.title || part.summary }}
            </p>
            <Button
                v-if="!view && part.reference"
                data-testid="miniapp-continue"
                variant="outline"
                :disabled="busy"
                :failed="Boolean(failure)"
                :error-hint="failure ? failureMessage : undefined"
                @click="open"
            >
                {{ t('miniapp.conversation.continue') }}
            </Button>
            <Button v-if="view" data-testid="miniapp-close" variant="ghost" @click="close">
                {{ t('miniapp.conversation.close') }}
            </Button>
        </div>
        <p v-if="!part.reference" role="status" class="text-sm text-text-secondary">
            {{ t('miniapp.conversation.unavailable') }}
        </p>
        <VisualReplyFrame
            v-if="nativeDocument"
            source=""
            :create-srcdoc="noDocument"
            :title="part.reference?.title"
            :native-document="nativeDocument"
            :theme-source="miniappThemeSource"
        />
        <details v-else-if="part.reference">
            <summary class="cursor-pointer text-xs text-text-secondary">
                {{ t('miniapp.conversation.parameters') }}
            </summary>
            <pre class="mt-2 overflow-auto font-mono text-xs text-text-secondary">{{
                JSON.stringify(part.reference.parameters, null, 2)
            }}</pre>
        </details>
    </section>
</template>
