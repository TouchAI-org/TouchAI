import {
    AppEvent,
    type AppEventMap,
    type KnowledgeIndexControlAction,
    type KnowledgeIndexControlEvent,
    type KnowledgeIndexProgress,
    type KnowledgeIndexState,
} from '@/app/api/windows/eventContracts';
import {
    knowledgeIndexProgress,
    pauseKnowledgeIndex,
    resumeKnowledgeIndex,
    subscribeKnowledgeIndex,
} from '@/modules/knowledge/public';
import { log } from '@/platform/diagnostics';
import { createWindowEvents, emitWindowEvent, listenWindowEvent } from '@/platform/windows/events';

const OWNER_LABEL = 'main';
const CONTROL_ACTIONS: KnowledgeIndexControlAction[] = ['poll', 'pause', 'resume'];
// Replies may only go to windows that hold this capability, never to an arbitrary label.
const CONTROL_SOURCES: string[] = ['main', 'settings'];

const indexEvents = createWindowEvents<Pick<AppEventMap, AppEvent.KNOWLEDGE_INDEX_PROGRESS>>({
    subscribe: [],
    publish: [AppEvent.KNOWLEDGE_INDEX_PROGRESS],
});

function undelivered(error: unknown): void {
    log.error('[KnowledgeIndex] Index event undelivered:', error);
}

function toControl(payload: unknown): KnowledgeIndexControlEvent | null {
    const event = payload as Partial<KnowledgeIndexControlEvent> | null;
    if (!event || typeof event.requestId !== 'string' || !event.requestId) return null;
    if (!CONTROL_ACTIONS.includes(event.action as KnowledgeIndexControlAction)) return null;
    if (typeof event.from !== 'string' || !CONTROL_SOURCES.includes(event.from)) return null;
    const action = event.action as KnowledgeIndexControlAction;
    return { action, requestId: event.requestId, from: event.from };
}

/** Serves this window's index task to the others, answering each valid control in turn. */
export function hostKnowledgeIndex(): () => void {
    let disposed = false;
    let stopControl: (() => void) | null = null;
    // A restarted host is a new owner, so the client cannot read its revision as a rewind.
    const ownerId = crypto.randomUUID();
    let revision = 0;

    function state(progress = knowledgeIndexProgress()): KnowledgeIndexState {
        return { ownerId, revision, progress };
    }

    function publish(progress: KnowledgeIndexProgress): void {
        if (disposed) return;
        revision += 1;
        const message = state(progress);
        void indexEvents.emit(AppEvent.KNOWLEDGE_INDEX_PROGRESS, message).catch(undelivered);
    }

    function handle(event: KnowledgeIndexControlEvent): void {
        if (disposed) return;
        if (event.action === 'pause') pauseKnowledgeIndex();
        if (event.action === 'resume') resumeKnowledgeIndex();
        // The reply carries the state the control produced, at the version it published.
        void emitWindowEvent(event.from, AppEvent.KNOWLEDGE_INDEX_ACK, {
            requestId: event.requestId,
            ...state(),
        }).catch(undelivered);
    }

    const stopWatcher = subscribeKnowledgeIndex(publish);
    void listenWindowEvent(OWNER_LABEL, AppEvent.KNOWLEDGE_INDEX_CONTROL, (payload) => {
        const event = toControl(payload);
        if (event) handle(event);
    })
        .then((unlisten) => {
            if (disposed) unlisten();
            else stopControl = unlisten;
        })
        .catch((error: unknown) => {
            log.error('[KnowledgeIndex] Index control listener unavailable:', error);
        });

    return () => {
        disposed = true;
        stopWatcher();
        stopControl?.();
    };
}
