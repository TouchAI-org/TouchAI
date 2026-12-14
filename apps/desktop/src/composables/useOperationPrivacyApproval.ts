import { onScopeDispose } from 'vue';

import { usePrivacyApi } from '@/app/api/privacy';
import { t } from '@/i18n';
import { privacyProtectionKindLabels } from '@/views/SettingsView/components/PrivacyFilter/privacyProtectionLabels';

import { useConfirm } from './useConfirm';

export function useOperationPrivacyApproval() {
    const api = usePrivacyApi();
    const { confirm } = useConfirm();
    onScopeDispose(
        api.registerOperationApproval((request, signal) => {
            const context = t('privacy.operation.context', {
                purpose: t(`privacy.operation.purpose.${request.purpose}`),
                recipient: request.recipient,
                model: request.model,
            });
            const risk = [
                request.kinds.length
                    ? t('privacy.operation.sensitive', {
                          kinds: request.kinds
                              .map((kind) => t(privacyProtectionKindLabels[kind]))
                              .join(', '),
                      })
                    : '',
                request.inspection !== 'complete'
                    ? t(`privacy.operation.${request.inspection}`)
                    : '',
            ]
                .filter(Boolean)
                .join('\n');
            return confirm(
                {
                    title: t('privacy.operation.title'),
                    message: `${context}\n\n${risk}\n\n${t('privacy.operation.once')}`,
                    confirmText: t('privacy.operation.send'),
                    type: 'warning',
                },
                signal
            );
        })
    );
}
