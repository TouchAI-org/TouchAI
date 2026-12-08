import { db } from '@database';
import { sessionTurns } from '@database/schema';
import type { OperationUsage } from '@touchai/models/contracts';

export async function recordOperationUsage(call: {
    purpose: string;
    model: string;
    provider: string;
    status: 'completed' | 'failed' | 'cancelled';
    durationMs: number;
    usage?: OperationUsage;
}) {
    await db
        .insert(sessionTurns)
        .values({
            kind: call.purpose,
            task_id: crypto.randomUUID(),
            model_name: call.model,
            provider_name: call.provider,
            status: call.status,
            duration_ms: call.durationMs,
            prompt_snapshot_json: '{}',
            llm_call_count: 1,
            unpriced_calls: 1,
            input_tokens: call.usage?.inputTokens ?? 0,
            output_tokens: call.usage?.outputTokens ?? 0,
            tokens_used:
                call.usage?.inputTokens !== undefined || call.usage?.outputTokens !== undefined
                    ? (call.usage.inputTokens ?? 0) + (call.usage.outputTokens ?? 0)
                    : null,
        })
        .run();
}
