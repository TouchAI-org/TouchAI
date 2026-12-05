import type {
    PrivacyApi,
    PrivacyOperationApprovalHandler,
    PrivacySettingsApi,
} from '@/app/api/privacy';
import { createPrivacyAdministration, createPrivacyReview } from '@/modules/privacy';
import { log } from '@/platform/diagnostics';
import { awaitAbortable, combineAbortSignals } from '@/utils/abort';

export function assemblePrivacyWindow(settings: PrivacySettingsApi) {
    const administration = createPrivacyAdministration();
    const review = createPrivacyReview();
    let disposed = false;
    let presenter:
        | { handler: PrivacyOperationApprovalHandler; lifetime: AbortController }
        | undefined;
    let clearedGeneration = -1;
    const clearAtGeneration = (generation: number) => {
        if (disposed || generation <= clearedGeneration) return;
        clearedGeneration = generation;
        review.clearPrivacyReview();
    };
    let unlisten: (() => void) | undefined;
    const ready = administration
        .onRecordsChanged((event) => {
            if (event?.cleared && typeof event.generation === 'number')
                clearAtGeneration(event.generation);
        })
        .then((stop) => {
            if (disposed) stop();
            else unlisten = stop;
        })
        .catch(() => log.warn('[PrivacyProtection] Could not subscribe to cleared review records'));
    const api = Object.freeze<PrivacyApi>({
        ...settings,
        ...administration,
        registerOperationApproval(handler) {
            presenter?.lifetime.abort();
            if (disposed) return () => {};
            const current = { handler, lifetime: new AbortController() };
            presenter = current;
            return () => {
                current.lifetime.abort();
                if (presenter === current) presenter = undefined;
            };
        },
        async requestOperationApproval(request, signal) {
            signal.throwIfAborted();
            const current = presenter;
            if (disposed || !current) return false;
            const combined = combineAbortSignals([signal, current.lifetime.signal]);
            try {
                const approved = await awaitAbortable(
                    () => current.handler(request, combined.signal),
                    combined.signal
                );
                combined.signal.throwIfAborted();
                return approved === true;
            } finally {
                combined.dispose();
            }
        },
        getReviewSnapshot: review.getReviewSnapshot,
        subscribeReview: review.subscribeReview,
        publishPrivacyReview: review.publishPrivacyReview,
        clearPrivacyReview: review.clearPrivacyReview,
        publishRestoredPrivacyReview: review.publishRestoredPrivacyReview,
        selectPrivacyAnnotations: review.selectPrivacyAnnotations,
        selectRestoredPrivacyAnnotations: review.selectRestoredPrivacyAnnotations,
        getReviewGeneration: review.privacyReviewGeneration,
        async clearRecords() {
            const generation = await administration.clearRecords();
            clearAtGeneration(generation);
        },
    });
    return Object.freeze({
        api,
        review,
        ready,
        dispose() {
            if (disposed) return;
            disposed = true;
            presenter?.lifetime.abort();
            presenter = undefined;
            unlisten?.();
            review.dispose();
        },
    });
}
