<script setup lang="ts">
    import { injectTooltipRootContext } from 'reka-ui';
    import { onMounted, watch } from 'vue';

    import TooltipTrigger from './TooltipTrigger.vue';

    const props = defineProps<{ element: HTMLElement; activation: 'pointer' | 'focus' }>();
    const root = injectTooltipRootContext();

    // Renderer-owned DOM (PhotoSwipe, Markdown) cannot be wrapped in a Vue slot.
    // Delegate its events to Reka; Reka still owns delay, hover grace and dismissal.
    onMounted(() =>
        watch(
            () => props.element,
            (element, _previous, cleanup) => {
                root.onTriggerChange(element);
                const enter = (event?: PointerEvent) => {
                    if (event?.pointerType !== 'touch' && !event?.buttons) root.onTriggerEnter();
                };
                const leave = () => root.onTriggerLeave();
                const focus = () => {
                    if (element.matches(':focus-visible')) root.onOpen();
                };
                const close = () => root.onClose();
                element.addEventListener('pointerenter', enter);
                element.addEventListener('pointerleave', leave);
                element.addEventListener('focus', focus);
                element.addEventListener('blur', close);
                element.addEventListener('pointerdown', close);
                if (props.activation === 'pointer') enter();
                else focus();
                cleanup(() => {
                    element.removeEventListener('pointerenter', enter);
                    element.removeEventListener('pointerleave', leave);
                    element.removeEventListener('focus', focus);
                    element.removeEventListener('blur', close);
                    element.removeEventListener('pointerdown', close);
                });
            },
            { immediate: true, flush: 'post' }
        )
    );

    watch(
        [() => props.element, root.open],
        ([element, open], _previous, cleanup) => {
            const id = root.contentId;
            if (!open || !id) return;
            const ids = new Set(
                (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
            );
            ids.add(id);
            element.setAttribute('aria-describedby', [...ids].join(' '));
            cleanup(() => {
                const remaining = (element.getAttribute('aria-describedby') ?? '')
                    .split(/\s+/)
                    .filter((value) => value && value !== id);
                if (remaining.length) element.setAttribute('aria-describedby', remaining.join(' '));
                else element.removeAttribute('aria-describedby');
            });
        },
        { flush: 'post' }
    );
</script>

<template>
    <TooltipTrigger as="span" :reference="element" class="hidden" aria-hidden="true" />
</template>
