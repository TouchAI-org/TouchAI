// Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/tooltip/lifecycle.ts
import { type Ref, watch } from 'vue';

import { useTooltipDismissal } from './dismissal';

export function useTooltipLifecycle(
    triggerRef: Ref<HTMLElement | undefined>,
    openRef: Ref<boolean>,
    dismiss: () => void
) {
    useTooltipDismissal(dismiss);
    watch(openRef, (open, _previous, cleanup) => {
        const trigger = triggerRef.value;
        // Virtual chart anchors use a hidden placeholder; Floating UI observes their reference.
        if (
            !open ||
            !trigger ||
            trigger.classList.contains('hidden') ||
            typeof IntersectionObserver === 'undefined'
        )
            return;
        const observer = new IntersectionObserver(([entry]) => {
            if (entry && !entry.isIntersecting) dismiss();
        });
        observer.observe(trigger);
        cleanup(() => observer.disconnect());
    });
    watch(triggerRef, (trigger, _previous, cleanup) => {
        if (!trigger) dismiss();
        else {
            const leave = (event: PointerEvent) => {
                if (!event.relatedTarget) dismiss();
            };
            trigger.addEventListener('pointerleave', leave);
            cleanup(() => trigger.removeEventListener('pointerleave', leave));
        }
    });
}
