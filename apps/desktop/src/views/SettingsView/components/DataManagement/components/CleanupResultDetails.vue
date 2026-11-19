<script setup lang="ts">
    import type { StorageCleanupResult } from '@/contracts/storage';
    import { t } from '@/i18n';

    import { storageErrorMessage } from './storageFeedback';

    defineProps<{
        result: Partial<StorageCleanupResult>;
        formatBytes: (bytes: number) => string;
    }>();
</script>

<template>
    <div
        v-if="result.pendingBytes || result.summary?.warnings.length"
        class="mt-3 w-full space-y-3 text-caption text-text-secondary"
    >
        <p v-if="result.pendingBytes">
            {{ t('settings.storage.results.pending', { size: formatBytes(result.pendingBytes) }) }}
        </p>
        <p v-if="result.summary?.warnings.length">
            {{
                storageErrorMessage(
                    result.summary.warnings[0],
                    'settings.storage.errors.scanIncomplete'
                )
            }}
        </p>
    </div>
</template>
