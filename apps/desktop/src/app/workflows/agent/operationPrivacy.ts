import { AgentError } from '@touchai/agent-core/contracts';

import type { PrivacySettingsApi } from '@/app/api/privacy';
import { maskTexts, PrivacyMaskingSession } from '@/modules/privacy';
import { awaitAbortable } from '@/utils/abort';

/** Changing document text or question keys changes the meaning of a vector or score. */
export function createOperationPrivacy(
    api: Pick<
        PrivacySettingsApi,
        'initialize' | 'getPrivacyFilterSettings' | 'getPrivacyFilterModelId'
    >
) {
    const snapshot = () =>
        JSON.stringify([api.getPrivacyFilterSettings(), api.getPrivacyFilterModelId()]);
    return async (input: object, signal: AbortSignal) => {
        const blocked = () => new AgentError('PRIVACY_FILTER_BLOCKED');
        await awaitAbortable(api.initialize, signal);
        const revision = snapshot();
        const settings = api.getPrivacyFilterSettings();
        if (settings.enabled) {
            const texts: string[] = [];
            let chars = 0;
            function visit(value: unknown, depth: number): void {
                if (depth > 32 || ArrayBuffer.isView(value) || value instanceof ArrayBuffer)
                    throw blocked();
                if (typeof value === 'string') {
                    chars += value.length;
                    if (texts.length >= 16384 || chars > 2_000_000) throw blocked();
                    texts.push(value);
                } else if (Array.isArray(value)) {
                    for (const child of value) visit(child, depth + 1);
                } else if (value && typeof value === 'object') {
                    for (const [key, child] of Object.entries(value)) {
                        visit(key, depth + 1);
                        visit(child, depth + 1);
                    }
                }
            }
            visit(input, 0);
            const session = new PrivacyMaskingSession();
            const model = api.getPrivacyFilterModelId();
            for (let index = 0; index < texts.length; index += 32) {
                const batch = texts.slice(index, index + 32);
                const masked = await awaitAbortable(
                    () => maskTexts(batch, settings, session, true, model),
                    signal
                ).catch(() => {
                    signal.throwIfAborted();
                    throw blocked();
                });
                if (batch.some((text, i) => text !== masked[i])) throw blocked();
            }
        }
        return () => {
            signal.throwIfAborted();
            if (revision !== snapshot()) throw blocked();
        };
    };
}
