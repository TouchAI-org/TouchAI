import { isMacPlatform } from '@/utils/shortcuts';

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
const INPUT_BACKGROUND = [
    '[data-search-input-background]',
    '[data-slot="reading-frame"]',
    '[data-slot="message-scroller-viewport"]',
    '[data-slot="message-scroller-content"]',
].join(',');

/** The main surface owns focus intent; the editor alone owns native text insertion. */
export function createSearchInputFocus(options: { available: () => boolean; focus: () => void }) {
    let compositionTarget: EventTarget | null = null;
    let pointer: { target: HTMLElement; x: number; y: number } | null = null;

    function isLocalTarget(event: Event) {
        return event
            .composedPath()
            .some((target) => target instanceof Element && target.closest(LOCAL_INTERACTION));
    }

    function handleKeyDown(event: KeyboardEvent) {
        if (compositionTarget || event.defaultPrevented || !options.available()) return;
        const target = event.target;
        const surface = target instanceof Element ? target.closest(INPUT_SURFACE) : null;
        const pageTarget = target === document.body || target === document || target === window;
        if (!surface && !(pageTarget && document.querySelector(INPUT_SURFACE))) return;
        if (isLocalTarget(event)) return;
        if (document.activeElement?.closest(LOCAL_INTERACTION)) return;

        const altGraph = event.getModifierState('AltGraph');
        if (event.metaKey || (event.ctrlKey && !altGraph)) return;
        if (event.altKey && !altGraph && !isMacPlatform()) return;
        const startsText =
            [...event.key].length === 1 ||
            event.key === 'Dead' ||
            event.key === 'Process' ||
            event.keyCode === 229;
        if (!startsText) return;

        // Stay in this native key dispatch. Replaying event.key loses IME/dead-key
        // state; deferring focus to a frame loses the first character instead.
        options.focus();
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
            !target.matches(INPUT_BACKGROUND) ||
            isLocalTarget(event)
        )
            return;
        if (compositionTarget) {
            // A background click must not end an in-flight native composition.
            event.preventDefault();
            return;
        }
        pointer = { target, x: event.clientX, y: event.clientY };
    }

    function handleMouseMove(event: MouseEvent) {
        if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 4)
            pointer = null;
    }

    function handleMouseUp(event: MouseEvent) {
        const click = pointer;
        pointer = null;
        if (
            !click ||
            event.button !== 0 ||
            event.defaultPrevented ||
            event.target !== click.target ||
            compositionTarget ||
            !options.available() ||
            Math.hypot(event.clientX - click.x, event.clientY - click.y) > 4
        )
            return;
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed) return;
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
        handleKeyDown,
        handleMouseDown,
        handleMouseMove,
        handleMouseUp,
        handleCompositionStart,
        handleCompositionEnd,
        reset,
    };
}
