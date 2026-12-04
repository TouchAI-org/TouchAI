import { anySignal } from 'any-signal';

/** SDK 7.1 aggregates internal signals even when its retries are disabled. */
export function ensureSdkAbortSignals(): void {
    if (typeof AbortSignal.any === 'function') return;
    Object.defineProperty(AbortSignal, 'any', {
        configurable: true,
        writable: true,
        value(signals: AbortSignal[]): AbortSignal {
            const aborted = signals.find((signal) => signal.aborted);
            return aborted ? AbortSignal.abort(aborted.reason) : anySignal(signals);
        },
    });
}
