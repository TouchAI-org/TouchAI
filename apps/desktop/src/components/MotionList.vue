<script setup lang="ts" generic="T">
    withDefaults(
        defineProps<{
            items: readonly T[];
            itemKey: (item: T) => string | number;
            gap?: boolean;
        }>(),
        { gap: true }
    );
    function setInert(element: Element, inert: boolean) {
        if (element instanceof HTMLElement) element.inert = inert;
    }
</script>

<template>
    <TransitionGroup
        name="t-list"
        tag="div"
        @before-leave="setInert($event, true)"
        @leave-cancelled="setInert($event, false)"
    >
        <div v-for="(item, index) in items" :key="itemKey(item)" class="t-list-row">
            <div class="t-list-row-inner">
                <div class="flow-root" :class="gap ? 'pt-2' : ''">
                    <slot :item="item" :index="index" />
                </div>
            </div>
        </div>
    </TransitionGroup>
</template>
