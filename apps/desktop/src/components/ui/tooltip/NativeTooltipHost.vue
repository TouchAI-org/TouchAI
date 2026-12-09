<script setup lang="ts">
    import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';

    import { useTooltipDismissal } from './dismissal';
    import Tooltip from './Tooltip.vue';
    import TooltipExternalTrigger from './TooltipExternalTrigger.vue';

    const target = shallowRef<HTMLElement>();
    const text = ref('');
    const activation = ref<'pointer' | 'focus'>('pointer');
    let revision = 0;

    function clear() {
        revision++;
        target.value = undefined;
        text.value = '';
    }
    useTooltipDismissal(clear);

    function readTitle(element: HTMLElement) {
        const nativeTitle = element.getAttribute('title');
        if (nativeTitle !== null) {
            element.setAttribute('data-native-tooltip', nativeTitle);
            element.removeAttribute('title');
            const unnamedButton =
                element.matches('button, [role="button"]') &&
                !element.getAttribute('aria-label') &&
                !element.getAttribute('aria-labelledby') &&
                !element.textContent?.trim();
            if (unnamedButton || element.dataset.nativeTooltipLabel === 'true') {
                element.setAttribute('aria-label', nativeTitle);
                element.dataset.nativeTooltipLabel = 'true';
            }
            if (
                !element.hasAttribute('aria-description') ||
                element.dataset.nativeTooltipDescription === 'true'
            ) {
                element.setAttribute('aria-description', nativeTitle);
                element.dataset.nativeTooltipDescription = 'true';
            }
        }
        return element.getAttribute('data-native-tooltip') ?? '';
    }

    async function activate(event: Event) {
        if (event instanceof PointerEvent && (event.pointerType === 'touch' || event.buttons))
            return;
        const element =
            event.target instanceof Element
                ? event.target.closest<HTMLElement>('[title], [data-native-tooltip]')
                : null;
        // iframe titles name the embedded document; its contents own their UI.
        if (
            !element ||
            element.tagName === 'IFRAME' ||
            element.closest('[data-slot="tooltip-content"]')
        )
            return;
        const value = readTitle(element);
        if (element.closest('[data-grace-area-trigger]')) return;
        if (!value || target.value === element) return;
        clear();
        const currentRevision = revision;
        await nextTick();
        if (currentRevision !== revision || !element.isConnected || document.hidden) return;
        if (event.type === 'pointerover' && !element.matches(':hover')) return;
        text.value = value;
        activation.value = event.type === 'focusin' ? 'focus' : 'pointer';
        target.value = element;
    }

    watch(target, (element, _previous, cleanup) => {
        if (!element) return;
        // Only the current external trigger is retained/observed. No scan of streamed DOM.
        const observer = new MutationObserver(() => {
            if (!element.isConnected) clear();
            else {
                text.value = readTitle(element);
                if (!text.value) clear();
            }
        });
        observer.observe(element, {
            attributes: true,
            attributeFilter: ['title', 'data-native-tooltip'],
        });
        observer.observe(document.body, { childList: true, subtree: true });
        cleanup(() => observer.disconnect());
    });

    onMounted(() => {
        document.addEventListener('pointerover', activate, true);
        document.addEventListener('focusin', activate, true);
    });
    onBeforeUnmount(() => {
        revision++;
        document.removeEventListener('pointerover', activate, true);
        document.removeEventListener('focusin', activate, true);
    });
</script>

<template>
    <Tooltip v-if="target" :text="text" @update:open="!$event && clear()">
        <TooltipExternalTrigger :element="target" :activation="activation" />
    </Tooltip>
</template>
