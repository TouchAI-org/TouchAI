<!-- Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/button/LogoButton.vue -->
<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { motion } from 'motion-v';
    import { computed, ref } from 'vue';

    import { useMotion } from '@/composables/useMotion';

    import Button from './Button.vue';

    defineProps<{ plain?: boolean }>();

    const hovered = ref(false);
    const focused = ref(false);
    const { transitions } = useMotion();
    const expanded = computed(() => hovered.value || focused.value);
    // Grow the 36px surround by 1px on each side; the logo and hit target stay fixed.
    const expandedScale = 19 / 18;
</script>

<template>
    <Button
        variant="logo"
        :class="{
            'hover:brightness-(--brightness-focus-image) focus-visible:bg-transparent focus-visible:brightness-(--brightness-focus-image)':
                plain,
        }"
        @pointerenter="hovered = $event.pointerType !== 'touch'"
        @pointerleave="hovered = false"
        @focus="focused = true"
        @blur="focused = false"
    >
        <motion.span
            v-if="!plain"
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
