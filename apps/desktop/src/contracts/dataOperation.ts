import { z } from 'zod';

export const dataOperationSchema = z.object({
    id: z.string().min(1).max(80),
    kind: z.enum(['export', 'import', 'cleanup', 'move', 'inspect']),
    state: z.enum([
        'running',
        'cancelling',
        'succeeded',
        'partial',
        'failed',
        'cancelled',
        'interrupted',
        'restart_required',
    ]),
    phase: z.string().max(40),
    completed: z.number().nonnegative(),
    total: z.number().nonnegative().nullable(),
    cancellable: z.boolean(),
    error: z.string().nullable(),
    result: z.unknown(),
    revision: z.number().nonnegative(),
});

export type DataOperationStatus = z.infer<typeof dataOperationSchema>;

export const isDataOperationBusy = (status: DataOperationStatus | null) =>
    status !== null && ['running', 'cancelling', 'restart_required'].includes(status.state);
