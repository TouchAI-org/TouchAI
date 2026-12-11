import type { ModelAssetReference, ModelOperationsApi } from '@/app/api/models/operations';
import { notify } from '@/app/api/windows/notifications';
import { t } from '@/i18n';

export function generatedImageActions(operations: ModelOperationsApi, asset: ModelAssetReference) {
    return {
        async copy() {
            try {
                await operations.copyOriginal(asset);
                return true;
            } catch {
                notify({ title: 'TouchAI', body: t('common.copyFailed') });
                return false;
            }
        },
        async save() {
            try {
                return await operations.saveOriginal(asset);
            } catch {
                notify({ title: 'TouchAI', body: t('imageEdit.saveFailed') });
                return false;
            }
        },
    };
}
