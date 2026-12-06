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

/** Keep a native text client ready before the OS dispatches the first IME key. */
export function createSearchInputFocus(options: { available: () => boolean; focus: () => void }) {
    let compositionTarget: EventTarget | null = null;
    let pointer: { surface: Element; x: number; y: number; dragged: boolean } | null = null;
    let restoreEpoch = 0;

    function isLocalTarget(event: Event) {
        return event
            .composedPath()
            .some((target) => target instanceof Element && target.closest(LOCAL_INTERACTION));
    }

    function hasReadingSelection() {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
        const anchor = selection.anchorNode;
        const element = anchor instanceof Element ? anchor : anchor?.parentElement;
        return Boolean(element?.closest(INPUT_SURFACE) && !element.closest(LOCAL_INTERACTION));
    }

    function restoreFocus() {
        if (pointer || compositionTarget || !options.available() || hasReadingSelection()) return;
        const surface = document.querySelector(INPUT_SURFACE);
        const active = document.activeElement;
        if (!surface || active?.closest(LOCAL_INTERACTION)) return;
        if (active && active !== document.body && active !== document.documentElement) {
            if (!surface.contains(active)) return;
            // An explicitly keyboard-focused reader keeps its native scrolling keys.
            if (active.matches('[data-slot="message-scroller-viewport"]:focus-visible')) return;
        }
        options.focus();
    }

    function handleFocusIn() {
        restoreFocus();
    }

    function scheduleFocusRestore() {
        const epoch = ++restoreEpoch;
        queueMicrotask(() => {
            if (epoch === restoreEpoch) restoreFocus();
        });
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

        // Last-resort routing for non-IME typing. Native IMEs require restoreFocus
        // to have run before this dispatch; a DOM keydown is already too late.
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
        };
    }

    function handleMouseMove(event: MouseEvent) {
        if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 4)
            pointer.dragged = true;
    }

    function handleMouseUp(event: MouseEvent) {
        const click = pointer;
        pointer = null;
        if (
            !click ||
            event.button !== 0 ||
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
        if (hasReadingSelection()) return;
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
        restoreEpoch += 1;
        pointer = null;
        compositionTarget = null;
    }

    return {
        isComposing: () => compositionTarget !== null,
        restoreFocus,
        handleFocusIn,
        scheduleFocusRestore,
        handleKeyDown,
        handleMouseDown,
        handleMouseMove,
        handleMouseUp,
        handleCompositionStart,
        handleCompositionEnd,
        reset,
    };
}
