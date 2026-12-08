// Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/tooltip/dismissal.ts
import { onBeforeUnmount, onMounted } from 'vue';

const subscribers = new Set<() => void>();

function dismissAll() {
    subscribers.forEach((dismiss) => dismiss());
}

function visibilityChanged() {
    if (document.hidden) dismissAll();
}

function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape') dismissAll();
}

function dismissOutsideContent(event: Event) {
    if (event.target instanceof Element && event.target.closest('[data-slot="tooltip-content"]'))
        return;
    dismissAll();
}

const windowEvents = ['blur', 'pagehide', 'hashchange', 'popstate', 'resize'] as const;

/** One listener set per renderer, including tooltips still waiting to open. */
export function useTooltipDismissal(dismiss: () => void) {
    onMounted(() => {
        if (subscribers.size === 0) {
            windowEvents.forEach((event) => window.addEventListener(event, dismissAll));
            document.addEventListener('visibilitychange', visibilityChanged);
            document.addEventListener('keydown', keydown, true);
            document.addEventListener('pointerdown', dismissOutsideContent, true);
            document.addEventListener('scroll', dismissOutsideContent, true);
            document.documentElement.addEventListener('pointerleave', dismissAll);
        }
        subscribers.add(dismiss);
    });
    onBeforeUnmount(() => {
        subscribers.delete(dismiss);
        if (subscribers.size === 0) {
            windowEvents.forEach((event) => window.removeEventListener(event, dismissAll));
            document.removeEventListener('visibilitychange', visibilityChanged);
            document.removeEventListener('keydown', keydown, true);
            document.removeEventListener('pointerdown', dismissOutsideContent, true);
            document.removeEventListener('scroll', dismissOutsideContent, true);
            document.documentElement.removeEventListener('pointerleave', dismissAll);
        }
    });
}
