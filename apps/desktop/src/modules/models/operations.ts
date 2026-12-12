import type {
    AiProvider,
    ModelDecisionRequest,
    ModelEmbeddingRequest,
    ModelImageRequest,
    ModelRerankRequest,
    OperationResult,
    OperationUsage,
} from '@touchai/models/contracts';
import { AiError, AiErrorCode, requireModelOperation } from '@touchai/models/contracts';

import { awaitAbortable, combineAbortSignals } from '@/utils/abort';

import type { ModelsModuleHost } from './contracts';
import type { ModelsModule } from './create';
import {
    createPurposeBinding,
    type ModelPurpose,
    readPurposeBinding,
    supportsPurpose,
} from './purposes';

export type OperationInput<T> = Omit<T, 'model' | 'providerOptions'>;
export interface OperationPrivacyContext {
    purpose: ModelPurpose;
    apiEndpoint: string;
    model: string;
}
export interface OperationPrivacyLease {
    readonly signal?: AbortSignal;
    authorize(): void;
    dispose(): void;
}
export interface OperationCallRecord {
    purpose: ModelPurpose;
    model: string;
    provider: string;
    status: 'completed' | 'failed' | 'cancelled';
    durationMs: number;
    usage?: OperationUsage;
}
export function createOperationRunner(host: {
    models: Pick<ModelsModule, 'createConnection'>;
    readConnection: ModelsModuleHost['readConnectionState'];
    binding(purpose: ModelPurpose): Promise<string>;
    protect(
        data: object,
        signal: AbortSignal,
        context: OperationPrivacyContext
    ): Promise<OperationPrivacyLease>;
    record(call: OperationCallRecord): Promise<void>;
    warn(): void;
}) {
    const lifetime = new AbortController();
    let active = 0;
    async function run<T extends OperationResult, I extends { signal?: AbortSignal }>(
        purpose: ModelPurpose,
        input: I,
        invoke: (
            provider: AiProvider,
            options: I & { model: string; signal: AbortSignal }
        ) => Promise<T>
    ): Promise<T> {
        if (active >= 8) throw new AiError(AiErrorCode.SERVICE_UNAVAILABLE);
        const { signal, dispose } = combineAbortSignals([lifetime.signal, input.signal]);
        active++;
        let connection: ReturnType<ModelsModule['createConnection']> | undefined;
        let privacy: OperationPrivacyLease | undefined;
        let call: OperationCallRecord | undefined;
        const started = performance.now();
        try {
            signal.throwIfAborted();
            const payload = { ...input };
            delete payload.signal;
            if ('providerOptions' in payload || 'model' in payload)
                throw new AiError(AiErrorCode.INVALID_CONFIG);
            const data = structuredClone(payload);
            const binding = await awaitAbortable(() => host.binding(purpose), signal);
            const ref = readPurposeBinding(binding);
            if (!ref) throw new AiError(AiErrorCode.INVALID_CONFIG);
            const profile = await awaitAbortable(() => host.readConnection(ref.providerId), signal);
            if (!profile?.enabled || (await createPurposeBinding(profile, ref.model)) !== binding)
                throw new AiError(AiErrorCode.INVALID_CONFIG);
            if (!supportsPurpose(profile.driver, purpose))
                throw new AiError(AiErrorCode.UNSUPPORTED_OPERATION);
            privacy = await host.protect(data, signal, {
                purpose,
                apiEndpoint: profile.apiEndpoint,
                model: ref.model,
            });
            const authorize = async () => {
                if ((await host.binding(purpose)) !== binding)
                    throw new AiError(AiErrorCode.INVALID_CONFIG);
                signal.throwIfAborted();
                privacy!.authorize();
            };
            connection = host.models.createConnection(profile, async () => {
                await authorize();
                call ??= {
                    purpose,
                    model: ref.model,
                    provider: profile.name ?? profile.driver,
                    status: 'failed',
                    durationMs: 0,
                };
            });
            const provider = connection.provider;
            const result = await awaitAbortable(
                () =>
                    invoke(provider, { ...data, model: ref.model, signal } as I & {
                        model: string;
                        signal: AbortSignal;
                    }),
                signal
            );
            if (call) call.usage = result.usage;
            if (!(await connection.isCurrent?.())) throw new AiError(AiErrorCode.INVALID_CONFIG);
            await authorize();
            if (call) call.status = 'completed';
            return result;
        } finally {
            connection?.dispose();
            privacy?.dispose();
            dispose();
            active--;
            if (call) {
                if (signal.aborted) call.status = 'cancelled';
                call.durationMs = Math.round(performance.now() - started);
                await host.record(call).catch(host.warn);
            }
        }
    }
    return Object.freeze({
        decision: (input: OperationInput<ModelDecisionRequest>) =>
            run(input.mode === 'emulated' ? 'decision-emulated' : 'decision', input, (p, o) =>
                requireModelOperation(p, 'decision')(o)
            ),
        embedding: (input: OperationInput<ModelEmbeddingRequest>) =>
            run('embedding', input, (p, o) => requireModelOperation(p, 'embedding')(o)),
        rerank: (input: OperationInput<ModelRerankRequest>) =>
            run('rerank', input, (p, o) => requireModelOperation(p, 'rerank')(o)),
        image: (input: OperationInput<ModelImageRequest>) =>
            run('image', input, (p, o) => requireModelOperation(p, 'image')(o)),
        dispose: () => lifetime.abort(),
    });
}
