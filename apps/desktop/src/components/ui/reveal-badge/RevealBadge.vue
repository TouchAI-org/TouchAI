<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { motion } from 'motion-v';
    import { computed, ref, watch } from 'vue';

    import { useMotion } from '@/composables/useMotion';

    const props = defineProps<{ label: string; iconSrc?: string; active?: boolean }>();
    const hovered = ref(false);
    const imageFailed = ref(false);
    const { transitions } = useMotion();
    const expanded = computed(() => hovered.value || props.active);
    watch(
        () => props.iconSrc,
        () => {
            imageFailed.value = false;
        }
    );
</script>

<template>
    <span
        data-slot="reveal-badge"
        :data-expanded="Boolean(expanded)"
        role="img"
        :aria-label="label"
        class="relative inline-flex h-5 shrink-0 items-center rounded-full text-caption leading-tight text-status-neutral"
        @pointerenter="hovered = $event.pointerType !== 'touch'"
        @pointerleave="hovered = false"
    >
        <motion.span
            aria-hidden="true"
            class="pointer-events-none absolute inset-0 rounded-full bg-status-neutral-surface"
            :initial="false"
            :animate="{ opacity: expanded ? 1 : 0 }"
            :transition="transitions.fast"
        />
        <span
            class="relative flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-provider-logo-surface"
            aria-hidden="true"
        >
            <img
                v-if="iconSrc && !imageFailed"
                :src="iconSrc"
                alt=""
                class="size-4 object-contain"
                @error="imageFailed = true"
            />
            <AppIcon v-else name="globe" class="size-4" />
        </span>
        <motion.span
            aria-hidden="true"
            data-slot="reveal-badge-label"
            class="relative block overflow-hidden"
            :initial="false"
            :animate="{ width: expanded ? 'auto' : 0, opacity: expanded ? 1 : 0 }"
            :transition="transitions.fast"
        >
            <span class="block max-w-40 truncate pr-2 pl-1">{{ label }}</span>
        </motion.span>
    </span>
</template>
