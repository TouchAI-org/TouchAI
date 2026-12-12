<script setup lang="ts">
    import EmptyState from '@components/EmptyState.vue';
    import MarkdownContent from '@components/MarkdownContent.vue';
    import { Button } from '@components/ui/button';
    import { Dialog, DialogContent, DialogTitle } from '@components/ui/dialog';
    import { IconTile } from '@components/ui/icon-tile';
    import { ProgressBar } from '@components/ui/progress-bar';
    import { ScrollFade } from '@components/ui/scroll-fade';
    import { computed } from 'vue';

    import type { AppUpdateReleaseSection } from '@/app/api/updates/releaseNotes';
    import { getLocale, t } from '@/i18n';
    import { mapErrorToUserCategory } from '@/i18n/errorCategory';
    import { formatShortDate } from '@/i18n/format';

    const props = defineProps<{
        title: string;
        version: string;
        channel: string;
        publishedAt?: string | null;
        hasUpdate: boolean;
        releaseNotes: string;
        releaseSections?: AppUpdateReleaseSection[];
        actionText: string;
        busy: boolean;
        downloadProgress?: number | null;
        packageSizeBytes?: number | null;
        downloadKind?: 'delta' | 'full' | null;
        error?: string | null;
    }>();

    defineEmits<{
        (event: 'close'): void;
        (event: 'action'): void;
    }>();

    const isDownloading = computed(
        () => props.downloadProgress !== null && props.downloadProgress !== undefined
    );
    const releaseSections = computed(() => {
        const sections = (props.releaseSections ?? []).filter((section) => section.notes.trim());
        if (sections.length > 0) {
            return sections;
        }

        return props.releaseNotes.trim()
            ? [
                  {
                      version: props.version,
                      publishedAt: props.publishedAt ?? null,
                      notes: props.releaseNotes,
                  },
              ]
            : [];
    });
    const showVersionHeadings = computed(() => releaseSections.value.length > 1);

    function releaseHeading(section: AppUpdateReleaseSection): string {
        const date = formatShortDate(section.publishedAt);
        return date ? `V${section.version} (${date})` : `V${section.version}`;
    }

    const versionLabel = computed(() => {
        const label = `${props.channel} V${props.version.replace(/^v/i, '')}`;
        const date = formatShortDate(props.publishedAt);
        const datedLabel = !date
            ? label
            : getLocale() === 'zh-CN'
              ? `${label}（${date}）`
              : `${label} (${date})`;
        if (
            !props.packageSizeBytes ||
            !Number.isFinite(props.packageSizeBytes) ||
            props.packageSizeBytes < 0
        )
            return datedLabel;
        const [divisor, unit] =
            props.packageSizeBytes >= 1_000_000_000
                ? ([1_000_000_000, 'gigabyte'] as const)
                : props.packageSizeBytes >= 1_000_000
                  ? ([1_000_000, 'megabyte'] as const)
                  : props.packageSizeBytes >= 1_000
                    ? ([1_000, 'kilobyte'] as const)
                    : ([1, 'byte'] as const);
        const size = new Intl.NumberFormat(getLocale(), {
            style: 'unit',
            unit,
            maximumFractionDigits: 1,
        }).format(props.packageSizeBytes / divisor);
        const sizeLabel =
            props.downloadKind === 'delta'
                ? t('settings.general.update.deltaSize', { size })
                : props.downloadKind === 'full'
                  ? t('settings.general.update.fullSize', { size })
                  : t('settings.general.update.packageSize', { size });
        return `${datedLabel} ${sizeLabel}`;
    });
</script>

<template>
    <Dialog :open="true" @update:open="(open) => !open && $emit('close')">
        <DialogContent
            class="flex w-11/12 max-w-120 flex-col gap-0 overflow-hidden p-0 font-serif"
            data-testid="settings-update-details-dialog"
            :aria-describedby="undefined"
        >
            <header class="flex shrink-0 flex-col items-center px-7 pt-8 pb-7 text-center">
                <IconTile icon="refresh" size="lg" tone="muted" class="mb-4" />
                <DialogTitle class="text-lg leading-7 font-medium text-text-heading">
                    {{ title }}
                </DialogTitle>
                <span
                    class="hairline mt-3 inline-flex items-center justify-center rounded-badge bg-surface-sunken px-2.5 py-1 text-dense leading-5 text-text-secondary"
                    data-testid="settings-update-dialog-version"
                >
                    {{ versionLabel }}
                </span>
            </header>

            <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-raised">
                <ScrollFade
                    v-if="hasUpdate || releaseSections.length > 0 || error"
                    class="settings-scrollbar settings-scrollbar-start-aligned min-h-0 flex-1 overscroll-contain px-7 py-6"
                    data-testid="settings-update-dialog-scroll"
                >
                    <div
                        v-if="hasUpdate || releaseSections.length > 0"
                        class="text-compact leading-6 text-text-primary"
                    >
                        <div v-if="releaseSections.length > 0">
                            <section
                                v-for="(section, index) in releaseSections"
                                :key="section.version"
                                :class="index > 0 ? 'hairline-t mt-6 pt-6' : undefined"
                                data-testid="settings-update-release-section"
                            >
                                <h1
                                    v-if="showVersionHeadings"
                                    class="mb-3 text-base leading-6 font-semibold text-text-heading"
                                >
                                    {{ releaseHeading(section) }}
                                </h1>
                                <MarkdownContent
                                    class="settings-update-release-notes"
                                    :content="section.notes"
                                    :final="true"
                                />
                            </section>
                        </div>
                        <EmptyState
                            v-else
                            :title="t('settings.general.update.dialog.noReleaseNotes')"
                            icon="document-text"
                        />
                    </div>

                    <ProgressBar
                        v-if="isDownloading"
                        :value="downloadProgress ?? 0"
                        :label="t('settings.update.downloadProgress')"
                        size="sm"
                        class="mt-4"
                    />
                </ScrollFade>

                <footer class="hairline-t flex shrink-0 flex-wrap justify-end gap-2 px-6 py-4">
                    <Button v-if="hasUpdate" variant="outline" @click="$emit('close')">
                        {{
                            t(
                                isDownloading
                                    ? 'settings.general.update.dialog.action.continueInBackground'
                                    : 'common.cancel'
                            )
                        }}
                    </Button>
                    <Button
                        variant="strong"
                        data-testid="settings-update-dialog-primary"
                        :disabled="hasUpdate && busy"
                        :failed="Boolean(error)"
                        :error-hint="error ? mapErrorToUserCategory(error).message : undefined"
                        @click="hasUpdate ? $emit('action') : $emit('close')"
                    >
                        {{ hasUpdate ? actionText : t('common.confirm') }}
                    </Button>
                </footer>
            </div>
        </DialogContent>
    </Dialog>
</template>

<style scoped>
    .settings-update-release-notes.touchai-markdown {
        --touchai-markdown-body-size: var(--text-compact);
        --touchai-markdown-body-leading: 1.72;
        --touchai-flow-paragraph-y: calc(var(--spacing) * 2.56);
        --touchai-flow-list-y: calc(var(--spacing) * 2.32);
        --touchai-flow-list-item-y: calc(var(--spacing) * 0.96);
        --touchai-flow-heading-1-mt: calc(var(--spacing) * 2.8);
        --touchai-flow-heading-1-mb: calc(var(--spacing) * 1.76);
        --touchai-flow-heading-2-mt: calc(var(--spacing) * 2.64);
        --touchai-flow-heading-2-mb: calc(var(--spacing) * 1.6);
        --touchai-flow-heading-3-mt: calc(var(--spacing) * 2.4);
        --touchai-flow-heading-3-mb: calc(var(--spacing) * 1.36);
        --touchai-heading-1-size: 1.18em;
        --touchai-heading-2-size: 1.12em;
        --touchai-heading-3-size: 1.08em;
        font-size: var(--text-compact);
        line-height: 1.72;
        letter-spacing: 0;
    }
</style>
