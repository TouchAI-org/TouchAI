const INPUT_SURFACE = '[data-search-input-surface]';
const LOCAL_INTERACTION = [
    'input',
    'textarea',
    'select',
    'button',
    'a[href]',
    '[contenteditable]:not([contenteditable="false"])',
    '[data-local-keyboard]',
    '[data-search-overlay-host]',
    '[inert]',
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[role="menu"]',
    '[role="listbox"]',
    '[role="tree"]',
    '[role="grid"]',
    '[role="textbox"]',
    '[role="combobox"]',
    '[role="button"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="switch"]',
    '[role="slider"]',
    '[role="separator"]',
].join(',');

/** Focus the composer after a background click without interrupting selection or composition. */
export function createSearchInputFocus(options: { available: () => boolean; focus: () => void }) {
    let compositionTarget: EventTarget | null = null;
    let pointer: {
        surface: Element;
        x: number;
        y: number;
        dragged: boolean;
        selection: Range | null;
    } | null = null;

    function isLocalTarget(event: Event) {
        return event
            .composedPath()
            .some((target) => target instanceof Element && target.closest(LOCAL_INTERACTION));
    }

    function getReadingSelection() {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
        const anchor = selection.anchorNode;
        const element = anchor instanceof Element ? anchor : anchor?.parentElement;
        return element?.closest(INPUT_SURFACE) && !element.closest(LOCAL_INTERACTION)
            ? selection.getRangeAt(0)
            : null;
    }

    function handleMouseDown(event: MouseEvent) {
        pointer = null;
        const target = event.target;
        if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            event.shiftKey ||
            !options.available() ||
            !(target instanceof HTMLElement) ||
            !target.closest(INPUT_SURFACE) ||
            isLocalTarget(event)
        )
            return;
        if (compositionTarget) {
            // A background click must not end an in-flight native composition.
            event.preventDefault();
            return;
        }
        pointer = {
            surface: target.closest(INPUT_SURFACE)!,
            x: event.clientX,
            y: event.clientY,
            dragged: false,
            selection: getReadingSelection()?.cloneRange() ?? null,
        };
    }

    function handleMouseMove(event: MouseEvent) {
        if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 4)
            pointer.dragged = true;
    }

    function handleClick(event: MouseEvent) {
        const click = pointer;
        pointer = null;
        if (
            !click ||
            event.button !== 0 ||
            event.detail > 1 ||
            event.defaultPrevented ||
            click.dragged ||
            !(event.target instanceof Node) ||
            !click.surface.contains(event.target) ||
            isLocalTarget(event) ||
            compositionTarget ||
            !options.available() ||
            Math.hypot(event.clientX - click.x, event.clientY - click.y) > 4
        )
            return;
        const selection = getReadingSelection();
        // A click may still expose the previous selection until selectionchange.
        // Preserve a selection created by this gesture, not the one it dismisses.
        if (
            selection &&
            (!click.selection ||
                selection.compareBoundaryPoints(Range.START_TO_START, click.selection) !== 0 ||
                selection.compareBoundaryPoints(Range.END_TO_END, click.selection) !== 0)
        )
            return;
        options.focus();
    }

    function handleCompositionStart(event: CompositionEvent) {
        compositionTarget = event.target;
        pointer = null;
    }

    function handleCompositionEnd() {
        compositionTarget = null;
    }

    function reset() {
        pointer = null;
        compositionTarget = null;
    }

    return {
        isComposing: () => compositionTarget !== null,
        handleMouseDown,
        handleMouseMove,
        handleClick,
        handleCompositionStart,
        handleCompositionEnd,
        reset,
    };
}
