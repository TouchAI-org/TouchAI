<!-- Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/attachment/AttachmentStack.vue -->
<script setup lang="ts">
    import { computed, ref, useId } from 'vue';

    import { useMotion } from '@/composables/useMotion';
    import { t } from '@/i18n';

    import AttachmentCard from './AttachmentCard.vue';

    const props = defineProps<{
        items: { id: string; name: string; size?: number; mimeType?: string }[];
    }>();
    const expanded = ref(false);
    const hovered = ref(false);
    const open = computed(() => props.items.length < 2 || expanded.value || hovered.value);
    const listId = useId();
    const { transitions } = useMotion();
</script>

<template>
    <div
        class="relative w-64 max-w-full self-end"
        data-local-keyboard
        data-attachment-kind="files"
        @mouseenter="hovered = true"
        @mouseleave="hovered = false"
    >
        <ul
            :id="listId"
            role="list"
            data-attachment-list
            :style="{
                height: `calc(var(--spacing) * ${open ? items.length * 16 - 2 : 14 + Math.min(items.length - 1, 2) * 1.5})`,
                transitionDuration: `${transitions.fast.duration}s`,
            }"
        >
            <li
                v-for="(item, index) in items"
                :key="item.id"
                :data-attachment-id="item.id"
                data-attachment-item
                :aria-hidden="!open && index > 0 ? true : undefined"
                :inert="!open && index > 0 ? true : undefined"
                :style="{
                    zIndex: items.length - index,
                    transform: `translateY(calc(var(--spacing) * -${open ? index * 16 : Math.min(index, 2) * 1.5})) scale(${open ? 1 : 1 - Math.min(index, 2) * 0.04})`,
                    opacity: open || index < 3 ? 1 : 0,
                    transitionDuration: `${transitions.fast.duration}s`,
                }"
            >
                <AttachmentCard :name="item.name" :size="item.size" :mime-type="item.mimeType" />
            </li>
        </ul>
        <button
            v-if="items.length > 1"
            type="button"
            :aria-expanded="open"
            :aria-controls="listId"
            :aria-label="t(open ? 'attachment.collapseFiles' : 'attachment.expandFiles')"
            class="absolute inset-0 z-10 cursor-pointer rounded-card"
            @click="
                expanded = !expanded;
                hovered = false;
            "
        />
    </div>
</template>

<style scoped>
    [data-attachment-list] {
        position: relative;
        isolation: isolate;
        margin: 0;
        padding: 0;
        list-style: none;
        transition-property: height;
        transition-timing-function: var(--ease-smooth-out);
    }
    [data-attachment-item] {
        position: absolute;
        right: 0;
        bottom: 0;
        left: 0;
        transform-origin: center bottom;
        transition-property: transform, opacity;
        transition-timing-function: var(--ease-smooth-out);
    }
</style>
