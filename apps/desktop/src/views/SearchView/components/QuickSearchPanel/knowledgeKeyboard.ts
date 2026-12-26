const NOTE_DIALOG_MARKER = '[data-knowledge-note-dialog]';

// Only the knowledge flow can say which alertdialog it asked for.
let knowledgeConfirmDepth = 0;

/** Declares a knowledge-owned confirm while it waits for an answer. */
export function beginKnowledgeConfirm(): () => void {
    knowledgeConfirmDepth += 1;
    return () => {
        knowledgeConfirmDepth = Math.max(0, knowledgeConfirmDepth - 1);
    };
}

/** A real knowledge modal is foreground, whatever the background panels report. */
export function knowledgeModalOpen(): boolean {
    if (document.querySelector(NOTE_DIALOG_MARKER)) return true;
    return knowledgeConfirmDepth > 0 && confirmLayer() !== null;
}

/** A confirm is teleported outside the note marker, so its open layer is named by role. */
function confirmLayer(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[role="alertdialog"][data-state="open"]');
}

// A dialog owns the marker; reka puts its focus traps beside the content, so resolve the parent.
function noteDialog(target: Element): HTMLElement | null {
    const marked = target.closest<HTMLElement>(NOTE_DIALOG_MARKER);
    if (marked) return marked;
    const dialog = target.closest<HTMLElement>('[role="dialog"]');
    return dialog?.querySelector(NOTE_DIALOG_MARKER) ? dialog : null;
}

export function knowledgeKeyboardOwner(event: KeyboardEvent): HTMLElement | null {
    const confirm = confirmLayer();
    if (confirm) return confirm;
    const target = event.target;
    if (!(target instanceof Element)) return null;
    const dialog = noteDialog(target);
    if (dialog) return dialog;
    const reader = target.closest('[data-search-knowledge-reader]');
    if (reader) return reader.closest<HTMLElement>('[data-knowledge-keyboard]');
    if (
        !['Enter', 'Tab'].includes(event.key) ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        event.keyCode === 229 ||
        !target.closest('input, textarea, [contenteditable="true"]')
    )
        return null;
    return (
        target
            .closest('[data-testid="search-view-card"]')
            ?.querySelector<HTMLElement>('[data-knowledge-keyboard="selected"]') ?? null
    );
}
