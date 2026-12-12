import { AgentError } from '@touchai/agent-core/contracts';

import type { PrivacyApi, PrivacyOperationApproval } from '@/app/api/privacy';
import type { OperationPrivacyContext, OperationPrivacyLease } from '@/modules/models';
import { maskTexts, PrivacyMaskingSession } from '@/modules/privacy';
import { awaitAbortable, combineAbortSignals } from '@/utils/abort';

function collectTexts(input: object): string[] {
    const texts: string[] = [];
    let chars = 0;
    let nodes = 0;
    function visit(value: unknown, depth: number): void {
        if (
            ++nodes > 65536 ||
            depth > 32 ||
            ArrayBuffer.isView(value) ||
            value instanceof ArrayBuffer
        )
            throw new Error('OPERATION_INPUT_UNINSPECTABLE');
        if (typeof value === 'string') {
            chars += value.length;
            if (texts.length >= 16384 || chars > 2_000_000)
                throw new Error('OPERATION_INPUT_UNINSPECTABLE');
            texts.push(value);
        } else if (Array.isArray(value)) {
            for (const child of value) visit(child, depth + 1);
        } else if (value && typeof value === 'object') {
            if (
                Object.getPrototypeOf(value) !== Object.prototype &&
                Object.getPrototypeOf(value) !== null
            )
                throw new Error('OPERATION_INPUT_UNINSPECTABLE');
            for (const [key, child] of Object.entries(value)) {
                visit(key, depth + 1);
                visit(child, depth + 1);
            }
        }
    }
    visit(input, 0);
    return texts;
}

/** Changing document text or question keys changes the meaning of a vector or score. */
export function createOperationPrivacy(
    api: Pick<
        PrivacyApi,
        | 'initialize'
        | 'getPrivacyFilterSettings'
        | 'getPrivacyFilterModelId'
        | 'subscribeSettings'
        | 'requestOperationApproval'
    >
) {
    const snapshot = () =>
        JSON.stringify([api.getPrivacyFilterSettings(), api.getPrivacyFilterModelId()]);
    return async (
        input: object,
        signal: AbortSignal,
        context: OperationPrivacyContext
    ): Promise<OperationPrivacyLease> => {
        const blocked = () => new AgentError('PRIVACY_FILTER_BLOCKED');
        await awaitAbortable(api.initialize, signal);
        const revision = snapshot();
        const settings = api.getPrivacyFilterSettings();
        const revoked = new AbortController();
        const combined = combineAbortSignals([signal, revoked.signal]);
        const stop = api.subscribeSettings(() => {
            if (revision !== snapshot()) revoked.abort(blocked());
        });
        const authorize = () => {
            combined.signal.throwIfAborted();
            if (revision !== snapshot()) throw blocked();
        };
        const dispose = () => {
            stop();
            revoked.abort(blocked());
            combined.dispose();
        };
        try {
            if (settings.operationMode !== 'allow') {
                const kinds = new Set<PrivacyOperationApproval['kinds'][number]>();
                let inspection: PrivacyOperationApproval['inspection'] = 'complete';
                let texts: string[] = [];
                try {
                    texts = collectTexts(input);
                } catch {
                    inspection = 'uninspectable';
                }
                const model = api.getPrivacyFilterModelId();
                for (let index = 0; index < texts.length; index += 32) {
                    // Reuse detection without retaining an entire task's originals or sending replacements.
                    const session = new PrivacyMaskingSession();
                    try {
                        await awaitAbortable(
                            () =>
                                maskTexts(
                                    texts.slice(index, index + 32),
                                    settings,
                                    session,
                                    true,
                                    model
                                ),
                            combined.signal
                        );
                        for (const { kind } of session.protectionSummary().categories)
                            kinds.add(kind);
                    } catch {
                        combined.signal.throwIfAborted();
                        inspection = 'failed';
                        break;
                    }
                }
                authorize();
                if (kinds.size || inspection !== 'complete') {
                    if (settings.operationMode !== 'ask') throw blocked();
                    const approved = await awaitAbortable(
                        () =>
                            api.requestOperationApproval(
                                {
                                    purpose: context.purpose,
                                    recipient: new URL(context.apiEndpoint).origin,
                                    model: context.model,
                                    kinds: [...kinds],
                                    inspection,
                                },
                                combined.signal
                            ),
                        combined.signal
                    );
                    if (!approved) throw blocked();
                }
            }
            authorize();
            return { authorize, dispose, signal: combined.signal };
        } catch (error) {
            dispose();
            throw error;
        }
    };
}
