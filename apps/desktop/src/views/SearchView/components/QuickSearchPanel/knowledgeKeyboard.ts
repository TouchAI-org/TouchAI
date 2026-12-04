/** The window capture router yields these keys to the result panel's document listener. */
export function knowledgeKeyboardOwner(event: KeyboardEvent): HTMLElement | null {
    const target = event.target;
    if (!(target instanceof Element)) return null;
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
