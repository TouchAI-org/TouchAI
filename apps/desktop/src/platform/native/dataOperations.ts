import { dataOperationSchema, type DataOperationStatus } from '@/contracts/dataOperation';
import { log } from '@/platform/diagnostics';
import { listenWindowEvent } from '@/platform/windows/events';

import { invoke } from './invoke';

export const dataOperations = {
    async status(): Promise<DataOperationStatus | null> {
        return dataOperationSchema.nullish().parse(await invoke('data_operation_status')) ?? null;
    },
    cancel: (id: string): Promise<void> => invoke('data_operation_cancel', { id }),
    acknowledge: (id: string): Promise<void> => invoke('data_operation_acknowledge', { id }),
    async observe(listener: (status: DataOperationStatus | null) => void): Promise<() => void> {
        let revision = -1;
        let disposed = false;
        let receivedEvent = false;
        const accept = (value: unknown) => {
            if (disposed) return false;
            const parsed = dataOperationSchema.nullish().safeParse(value);
            if (!parsed.success) return false;
            const status = parsed.data ?? null;
            if (status && status.revision <= revision) return false;
            if (status) revision = status.revision;
            listener(status);
            return true;
        };
        const stop = await listenWindowEvent('settings', 'data-operation:changed', (value) => {
            if (value !== null) {
                receivedEvent = accept(value) || receivedEvent;
                return;
            }
            receivedEvent = true;
            const currentRevision = revision;
            void dataOperations
                .status()
                .then((status) => {
                    if (status || revision === currentRevision) accept(status);
                })
                .catch((error) => log.error('Failed to reconcile dismissed data operation', error));
        });
        try {
            const status = await dataOperations.status();
            if (!receivedEvent) accept(status);
        } catch (error) {
            stop();
            throw error;
        }
        return () => {
            disposed = true;
            stop();
        };
    },
};
