import { modelOperationCapabilitiesSchema } from '@touchai/models/catalog';
import type { ModelOperationCapabilities } from '@touchai/models/contracts';
import { z } from 'zod';

const upstreamOperationsSchema = z.object({ operations: z.string() });

export function readUpstreamModelOperations(
    value: string | null
): ModelOperationCapabilities | undefined {
    if (!value) return undefined;
    try {
        const metadata = upstreamOperationsSchema.safeParse(JSON.parse(value));
        if (!metadata.success) return undefined;
        const operations = modelOperationCapabilitiesSchema.safeParse(
            JSON.parse(metadata.data.operations)
        );
        return operations.success ? operations.data : undefined;
    } catch {
        return undefined;
    }
}
