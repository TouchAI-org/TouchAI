<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { motion } from 'motion-v';
    import { computed, ref } from 'vue';

    import { useMotion } from '@/composables/useMotion';

    import Button from './Button.vue';

    const hovered = ref(false);
    const focused = ref(false);
    const { transitions } = useMotion();
    const expanded = computed(() => hovered.value || focused.value);
    // The 36px surround grows to 40px without moving the 32px logo or its hit target.
    const expandedScale = 10 / 9;
</script>

<template>
    <Button
        variant="logo"
        @pointerenter="hovered = true"
        @pointerleave="hovered = false"
        @focus="focused = true"
        @blur="focused = false"
    >
        <motion.span
            data-slot="logo-surround"
            aria-hidden="true"
            class="pointer-events-none absolute inset-0 rounded-full bg-model-logo-surround"
            :initial="false"
            :animate="{ scale: expanded ? expandedScale : 1 }"
            :transition="transitions.quick"
        />
        <span class="relative inline-flex size-8 items-center justify-center"><slot /></span>
    </Button>
</template>

<style scoped>
    :focus-visible [data-slot='logo-surround'] {
        background-image: linear-gradient(var(--color-focus-tint), var(--color-focus-tint));
    }
</style>
