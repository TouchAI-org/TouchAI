// Copyright (c) 2026. 千诚. Licensed under GPL v3
import { animate } from 'motion-v';

const OPACITY = '--touchai-scrollbar-opacity';
type Animation = ReturnType<typeof animate>;
const quietPositions = new WeakMap<HTMLElement, { top: number; left: number }>();

/** An automatic placement should scroll the content without revealing its scrollbar. */
export function setScrollTopWithoutReveal(element: HTMLElement, top: number): void {
    const previous = element.scrollTop;
    element.scrollTop = top;
    const actual = element.scrollTop;
    if (actual !== previous) {
        quietPositions.set(element, { top: actual, left: element.scrollLeft });
    }
}

/** Native scrollports keep ownership of layout, hit testing, scrolling and dragging.
 * Reka ScrollArea requires replacing the viewport, which breaks renderer/virtualizer refs.
 * This owner only animates activity; it never measures or moves a thumb. */
export function installScrollbars(document: Document): () => void {
    const view = document.defaultView!;
    const active = new Map<
        HTMLElement,
        { animation?: Animation; timer?: number; showing: boolean; opacity: number }
    >();
    let hovered = new Set<HTMLElement>();
    let focused = new Set<HTMLElement>();
    let dragging: HTMLElement | null = null;
    let keyboard = true;
    const abort = new AbortController();
    const options = { capture: true, passive: true, signal: abort.signal };
    const reduced = view.matchMedia?.('(prefers-reduced-motion: reduce)');

    function seconds(token: string, fallback: number): number {
        const value = view
            .getComputedStyle(document.documentElement)
            .getPropertyValue(token)
            .trim();
        return value ? parseFloat(value) / (value.endsWith('ms') ? 1000 : 1) : fallback;
    }

    function duration(show: boolean): number {
        if (reduced?.matches || document.documentElement.hasAttribute('data-reduced-motion'))
            return 0;
        const scale = parseFloat(
            view
                .getComputedStyle(document.documentElement)
                .getPropertyValue('--motion-duration-scale')
        );
        return (
            seconds(show ? '--duration-quick-base' : '--duration-micro-base', show ? 0.15 : 0.08) *
            (Number.isFinite(scale) ? scale : 1)
        );
    }

    function held(element: HTMLElement) {
        return hovered.has(element) || focused.has(element) || dragging === element;
    }

    function observeActive() {
        removals.disconnect();
        if (!active.size) return;
        removals.observe(document, { childList: true, subtree: true });
        for (const element of active.keys()) {
            removals.observe(element, { attributes: true, attributeFilter: ['style'] });
        }
    }

    function forget(element: HTMLElement) {
        active.get(element)?.animation?.stop();
        view.clearTimeout(active.get(element)?.timer);
        element.style.removeProperty(OPACITY);
        active.delete(element);
        hovered.delete(element);
        focused.delete(element);
        if (dragging === element) dragging = null;
        observeActive();
    }

    function show(element: HTMLElement) {
        if (element.dataset.scrollbar === 'hidden') return;
        const previous = active.get(element);
        view.clearTimeout(previous?.timer);
        if (previous?.showing) return;
        previous?.animation?.stop();
        const state = {
            showing: true,
            opacity: previous?.opacity ?? 0,
            animation: undefined as Animation | undefined,
            timer: undefined as number | undefined,
        };
        active.set(element, state);
        if (!previous) observeActive();
        state.animation = animate(state.opacity, 1, {
            duration: duration(true),
            ease: 'easeOut',
            onUpdate: (value) => {
                state.opacity = value;
                element.style.setProperty(OPACITY, String(value));
            },
        });
    }

    function hide(element: HTMLElement) {
        const state = active.get(element);
        if (!state || held(element)) return;
        view.clearTimeout(state.timer);
        state.timer = view.setTimeout(
            () => {
                state.animation?.stop();
                state.showing = false;
                state.animation = animate(state.opacity, 0, {
                    duration: duration(false),
                    ease: 'easeOut',
                    onUpdate: (value) => {
                        state.opacity = value;
                        element.style.setProperty(OPACITY, String(value));
                    },
                    onComplete: () => forget(element),
                });
            },
            seconds('--scrollbar-hide-delay', 0.3) * 1000
        );
    }

    function ancestors(target: EventTarget | null): Set<HTMLElement> {
        const found = new Set<HTMLElement>();
        let element = target instanceof Element ? target : null;
        while (element) {
            if (element instanceof HTMLElement) {
                const css = view.getComputedStyle(element);
                if (/(auto|scroll)/.test(`${css.overflowX} ${css.overflowY}`)) found.add(element);
            }
            const parent = element.parentElement;
            const root = element.getRootNode();
            element = parent ?? (root instanceof ShadowRoot ? root.host : null);
        }
        const page = document.scrollingElement;
        if (
            page instanceof HTMLElement &&
            (page.scrollHeight > page.clientHeight || page.scrollWidth > page.clientWidth)
        )
            found.add(page);
        return found;
    }

    function updateHover(target: EventTarget | null) {
        const previous = hovered;
        hovered = target ? ancestors(target) : new Set();
        hovered.forEach(show);
        previous.forEach((element) => {
            if (!hovered.has(element)) hide(element);
        });
    }

    function updateFocus(target: EventTarget | null) {
        const previous = focused;
        focused = target && keyboard ? ancestors(target) : new Set();
        focused.forEach(show);
        previous.forEach((element) => {
            if (!focused.has(element)) hide(element);
        });
    }

    function reset() {
        [...active.keys()].forEach(forget);
        hovered.clear();
        focused.clear();
        dragging = null;
    }

    const removals = new MutationObserver((records) => {
        for (const element of active.keys()) if (!element.isConnected) forget(element);
        for (const record of records) {
            if (record.type !== 'attributes' || !(record.target instanceof HTMLElement)) continue;
            const element = record.target;
            const state = active.get(element);
            // Renderers can replace the entire style attribute during a streamed update.
            if (state && !element.style.getPropertyValue(OPACITY)) {
                element.style.setProperty(OPACITY, String(state.opacity));
            }
        }
    });
    const settleReducedMotion = () => {
        if (!reduced?.matches && !document.documentElement.hasAttribute('data-reduced-motion'))
            return;
        for (const [element, state] of active) {
            if (!state.showing) forget(element);
            else {
                state.animation?.stop();
                state.opacity = 1;
                element.style.setProperty(OPACITY, '1');
            }
        }
    };
    const preferences = new MutationObserver(settleReducedMotion);
    preferences.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-reduced-motion'],
    });
    reduced?.addEventListener('change', settleReducedMotion, { signal: abort.signal });
    document.addEventListener(
        'pointerover',
        (event) => {
            if (event.pointerType !== 'touch') updateHover(event.composedPath()[0] ?? event.target);
        },
        options
    );
    document.addEventListener(
        'pointerout',
        (event) => {
            if (event.pointerType !== 'touch') updateHover(event.relatedTarget);
        },
        options
    );
    document.addEventListener('focusin', (event) => updateFocus(event.target), options);
    document.addEventListener('focusout', (event) => updateFocus(event.relatedTarget), options);
    document.addEventListener(
        'keydown',
        () => {
            keyboard = true;
            updateFocus(document.activeElement);
        },
        options
    );
    document.addEventListener(
        'scroll',
        (event) => {
            const element = event.target === document ? document.scrollingElement : event.target;
            if (!(element instanceof HTMLElement)) return;
            const quiet = quietPositions.get(element);
            if (quiet) {
                quietPositions.delete(element);
                // A user can move the viewport before the browser delivers the queued event.
                if (quiet.top === element.scrollTop && quiet.left === element.scrollLeft) return;
            }
            show(element);
            hide(element);
        },
        options
    );
    document.addEventListener(
        'pointerdown',
        (event) => {
            keyboard = false;
            updateFocus(null);
            if (event.pointerType === 'touch') {
                updateHover(null);
                return;
            }
            const element = event.target;
            if (!(element instanceof HTMLElement)) return;
            const box = element.getBoundingClientRect();
            const x = event.clientX - box.left;
            const y = event.clientY - box.top;
            // Native scrollbar pointer events target the scrollport, including its transparent hit area.
            const vertical =
                element.scrollHeight > element.clientHeight &&
                (x >= element.clientLeft + element.clientWidth || x < element.clientLeft);
            const horizontal =
                element.scrollWidth > element.clientWidth &&
                y >= element.clientTop + element.clientHeight;
            if (vertical || horizontal) {
                dragging = element;
                show(element);
            }
        },
        options
    );
    const release = (event: PointerEvent) => {
        const previous = dragging;
        dragging = null;
        if (event.pointerType !== 'touch')
            updateHover(document.elementFromPoint(event.clientX, event.clientY));
        if (previous) hide(previous);
    };
    document.addEventListener('pointerup', release, options);
    document.addEventListener('pointercancel', release, options);
    view.addEventListener('blur', reset, { ...options, capture: false });
    document.addEventListener(
        'visibilitychange',
        () => {
            if (document.hidden) reset();
        },
        options
    );

    return () => {
        abort.abort();
        reset();
        removals.disconnect();
        preferences.disconnect();
    };
}
