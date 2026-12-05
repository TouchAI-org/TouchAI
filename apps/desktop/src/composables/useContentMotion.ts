import { animate, type AnimationPlaybackControls } from 'motion-v';
import { type ObjectDirective, onScopeDispose, watch } from 'vue';

import { useMotion } from './useMotion';

function useArrivalMotion(kind: 'content' | 'item') {
    const { reducedMotion, transitions, windowVisible } = useMotion();
    const animations = new Map<HTMLElement, AnimationPlaybackControls>();
    const revealed = new WeakMap<HTMLElement, unknown>();
    watch([reducedMotion, windowVisible], ([reduced, visible]) => {
        if (reduced || !visible) for (const animation of animations.values()) animation.complete();
    });
    onScopeDispose(() => {
        for (const animation of animations.values()) animation.cancel();
        animations.clear();
    });
    function arrive(element: HTMLElement, identity: unknown) {
        if (kind === 'item') {
            if (identity == null || revealed.get(element) === identity) return;
            revealed.set(element, identity);
        }
        if (identity == null || identity === false || reducedMotion.value || !windowVisible.value) {
            animations.get(element)?.complete();
            animations.delete(element);
            return;
        }
        animations.get(element)?.cancel();
        const offset =
            kind === 'content'
                ? parseFloat(getComputedStyle(element).getPropertyValue('--distance-micro')) || 0
                : 0;
        const animation = animate(
            element,
            kind === 'item' ? { opacity: [0, 1] } : { opacity: [0.5, 1], y: [offset, 0] },
            kind === 'item' ? transitions.value.quick : transitions.value.fast
        );
        animations.set(element, animation);
        void animation.then(() => {
            if (animations.get(element) === animation) animations.delete(element);
        });
    }
    const vContentMotion: ObjectDirective<HTMLElement> = {
        mounted: (element, binding) => arrive(element, binding.value),
        updated(element, binding) {
            if (binding.value !== binding.oldValue) arrive(element, binding.value);
        },
        unmounted(element) {
            animations.get(element)?.cancel();
            animations.delete(element);
        },
    };
    return vContentMotion;
}

/** Animate a changed presentation identity without remounting its stateful content. */
export function useContentMotion() {
    return useArrivalMotion('content');
}

/** Callers mark successful additions only, never searches or initial hydration. */
export function useItemMotion() {
    return useArrivalMotion('item');
}
