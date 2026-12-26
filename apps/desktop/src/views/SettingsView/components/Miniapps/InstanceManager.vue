<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3. -->
<script setup lang="ts">
    import { Button } from '@components/ui/button';
    import { ScrollFade } from '@components/ui/scroll-fade';
    import { Switch } from '@components/ui/switch';
    import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { useMiniappsApi } from '@/app/api/miniapps';
    import { AppEvent } from '@/app/api/miniapps';
    import { type MiniappInstance, type MiniappInstancePreferences } from '@/app/api/miniapps';
    import { type MiniappInstalledApp } from '@/app/api/miniapps';
    import { miniappThemeSource } from '@/components/miniapps/runtimeTheme';
    import { useAlert } from '@/composables/useAlert';
    import { getLocale, t } from '@/i18n';
    const { events: eventService, miniappInstances } = useMiniappsApi();

    const props = defineProps<{ app: MiniappInstalledApp }>();
    const alert = useAlert();
    const result = shallowRef<Awaited<ReturnType<typeof miniappInstances.list>> | null>(null);
    const busy = ref(false),
        failed = ref(false);
    let disposed = false;
    let stopUpdates: (() => void) | undefined;
    let refreshPending = false;
    async function refresh() {
        if (busy.value || disposed) return;
        busy.value = true;
        failed.value = false;
        try {
            const next = await miniappInstances.list(props.app.record.appId);
            if (!disposed) result.value = next;
        } catch {
            if (!disposed) {
                failed.value = true;
                log.warn('[MiniappInstanceManager] Instance list failed');
            }
        } finally {
            if (!disposed) {
                busy.value = false;
                if (refreshPending) {
                    refreshPending = false;
                    void refresh();
                }
            }
        }
    }
    async function act(current: MiniappInstance, operation: () => Promise<MiniappInstance>) {
        if (busy.value || disposed) return;
        busy.value = true;
        failed.value = false;
        try {
            const next = await operation();
            if (!disposed && result.value)
                result.value = {
                    ...result.value,
                    instances: result.value.instances.map((item) =>
                        item.instance.instanceId === current.instance.instanceId ? next : item
                    ),
                };
        } catch {
            if (!disposed) {
                alert.error(t('miniapp.instances.failed'));
                log.warn('[MiniappInstanceManager] Instance action failed');
            }
        } finally {
            if (!disposed) {
                busy.value = false;
                if (refreshPending) {
                    refreshPending = false;
                    void refresh();
                }
            }
        }
    }
    function update(
        item: MiniappInstance,
        changes: Partial<Pick<MiniappInstancePreferences, 'paused' | 'pinned' | 'restore'>>
    ) {
        return act(item, () => miniappInstances.update(item, changes));
    }
    function open(item: MiniappInstance) {
        return act(item, async () => {
            const opened = await miniappInstances.open(item, miniappThemeSource.read());
            refreshPending = true;
            return opened;
        });
    }
    function savePlacement(item: MiniappInstance) {
        return act(item, () => miniappInstances.savePlacement(item));
    }
    function resizeWidget(item: MiniappInstance, size: 'square-small' | 'square-medium') {
        return act(item, () => miniappInstances.resizeWidget(item, size));
    }
    function setMonitor(item: MiniappInstance, enabled: boolean) {
        return act(item, () => miniappInstances.setMonitor(item, enabled));
    }
    function readingTime(timestamp: number) {
        return new Intl.DateTimeFormat(getLocale(), {
            dateStyle: 'short',
            timeStyle: 'medium',
        }).format(timestamp);
    }
    onMounted(refresh);
    onMounted(() => {
        void eventService
            .on(AppEvent.MINIAPP_INSTANCE_CHANGED, ({ appId, error }) => {
                if (appId !== props.app.record.appId || disposed) return;
                if (error) {
                    alert.error(t('miniapp.instances.failed'));
                    log.warn('[MiniappInstanceManager] Instance update failed');
                    return;
                }
                if (busy.value) refreshPending = true;
                else void refresh();
            })
            .then((stop) => {
                if (disposed) stop();
                else stopUpdates = stop;
            })
            .catch(() => {
                if (!disposed) {
                    alert.error(t('miniapp.instances.failed'));
                    log.warn('[MiniappInstanceManager] Update listener failed');
                }
            });
    });
    onBeforeUnmount(() => {
        disposed = true;
        stopUpdates?.();
    });
</script>

<template>
    <section class="space-y-3 border-t border-border-subtle pt-4" :aria-busy="busy">
        <div class="flex items-center justify-between gap-2">
            <h4 class="text-sm font-medium text-text-primary">
                {{ t('miniapp.instances.title') }}
            </h4>
            <Button
                variant="ghost"
                :disabled="busy"
                :failed="failed"
                :error-hint="failed ? t('miniapp.instances.failed') : undefined"
                @click="refresh"
            >
                {{ t('settings.miniapps.refresh') }}
            </Button>
        </div>
        <p
            v-if="result && !result.instances.length"
            role="status"
            class="text-sm text-text-secondary"
        >
            {{ t('miniapp.instances.empty') }}
        </p>
        <article
            v-for="item in result?.instances ?? []"
            :key="item.instance.instanceId"
            class="space-y-3 rounded-card border border-border-subtle p-3"
        >
            <div class="flex items-baseline justify-between gap-2">
                <span class="text-sm font-medium text-text-primary">
                    {{
                        app.package.manifest.contributes.entries.find(
                            (entry) => entry.id === item.instance.entryId
                        )?.title ?? item.instance.entryId
                    }}
                </span>
                <span class="text-xs text-text-secondary">
                    {{ t(`settings.miniapps.mode.${item.instance.mode}`) }} ·
                    {{
                        t(
                            item.preferences.paused
                                ? 'miniapp.instances.paused'
                                : item.running
                                  ? 'miniapp.instances.running'
                                  : 'miniapp.instances.stopped'
                        )
                    }}
                </span>
            </div>
            <details>
                <summary class="cursor-pointer text-xs text-text-secondary">
                    {{ t('miniapp.conversation.parameters') }}
                </summary>
                <ScrollFade
                    as="pre"
                    tabindex="0"
                    class="mt-2 max-h-40 overflow-x-auto font-mono text-xs text-text-secondary"
                >
                    {{ JSON.stringify(item.instance.parameters, null, 2) }}
                </ScrollFade>
            </details>
            <div v-if="item.monitor" class="space-y-2">
                <div class="flex flex-wrap items-center gap-3">
                    <label class="flex items-center gap-2 text-sm text-text-secondary">
                        <Switch
                            data-testid="miniapp-monitor-toggle"
                            :model-value="item.monitor.record.enabled"
                            :disabled="
                                busy ||
                                (!item.monitor.record.enabled &&
                                    (item.preferences.paused || !app.record.enabled))
                            "
                            :aria-label="t('miniapp.monitor.enable')"
                            @update:model-value="setMonitor(item, $event)"
                        />
                        {{ t('miniapp.monitor.enable') }}
                    </label>
                    <span class="text-xs text-text-secondary" role="status">
                        {{
                            t(
                                item.monitor.running
                                    ? 'miniapp.monitor.running'
                                    : item.monitor.record.enabled
                                      ? 'miniapp.monitor.stopped'
                                      : 'miniapp.monitor.off'
                            )
                        }}
                    </span>
                </div>
                <p v-if="item.monitor.record.lastSuccess" class="text-xs text-text-secondary">
                    {{
                        t('miniapp.monitor.lastSuccess', {
                            time: readingTime(item.monitor.record.lastSuccess.fetchedAt),
                        })
                    }}
                </p>
                <p
                    v-if="item.monitor.record.lastError"
                    role="status"
                    class="text-xs text-text-warning"
                >
                    {{ t('miniapp.monitor.failed') }}
                </p>
            </div>
            <div class="flex flex-wrap items-center gap-3">
                <Button
                    v-for="size in item.widgetSizes ?? []"
                    :key="size"
                    variant="outline"
                    :disabled="busy || !item.running"
                    @click="resizeWidget(item, size)"
                >
                    {{
                        t(
                            size === 'square-small'
                                ? 'miniapp.instances.small'
                                : 'miniapp.instances.medium'
                        )
                    }}
                </Button>
                <Button
                    v-if="item.instance.mode !== 'conversation_app'"
                    variant="outline"
                    :disabled="busy || item.preferences.paused || !app.record.enabled"
                    @click="open(item)"
                >
                    {{ t('settings.miniapps.runtime.open') }}
                </Button>
                <Button
                    variant="ghost"
                    data-testid="miniapp-instance-pause"
                    :disabled="busy"
                    @click="update(item, { paused: !item.preferences.paused })"
                >
                    {{
                        t(
                            item.preferences.paused
                                ? 'miniapp.instances.resume'
                                : 'miniapp.instances.pause'
                        )
                    }}
                </Button>
                <template v-if="item.instance.mode !== 'conversation_app'">
                    <label class="flex items-center gap-2 text-sm text-text-secondary">
                        <Switch
                            :model-value="item.preferences.pinned"
                            :disabled="busy"
                            :aria-label="t('miniapp.instances.pin')"
                            @update:model-value="update(item, { pinned: $event })"
                        />
                        {{ t('miniapp.instances.pin') }}
                    </label>
                    <label class="flex items-center gap-2 text-sm text-text-secondary">
                        <Switch
                            :model-value="item.preferences.restore"
                            :disabled="busy"
                            :aria-label="t('miniapp.instances.restore')"
                            @update:model-value="update(item, { restore: $event })"
                        />
                        {{ t('miniapp.instances.restore') }}
                    </label>
                    <Button
                        v-if="item.running"
                        variant="ghost"
                        :disabled="busy"
                        @click="savePlacement(item)"
                    >
                        {{ t('miniapp.instances.placement') }}
                    </Button>
                </template>
            </div>
        </article>
        <p
            v-for="problem in result?.diagnostics ?? []"
            :key="problem.packagePath"
            role="alert"
            class="text-sm break-all text-text-danger"
        >
            {{ problem.packagePath }} · {{ t('settings.miniapps.manage.damaged') }}
        </p>
        <p v-if="result?.truncated" role="status" class="text-sm text-text-warning">
            {{ t('settings.miniapps.truncated') }}
        </p>
    </section>
</template>
