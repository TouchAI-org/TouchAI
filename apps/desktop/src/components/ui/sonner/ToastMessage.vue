<script setup lang="ts">
    import { motion } from 'motion-v';

    import { useMotion } from '@/composables/useMotion';

    defineProps<{ message: string }>();
    const { reducedMotion, transitions } = useMotion();
</script>

<template>
    <motion.span
        class="block"
        :initial="{
            opacity: 0,
            filter: reducedMotion ? 'blur(0px)' : 'blur(var(--distance-micro))',
        }"
        :animate="{ opacity: 1, filter: 'blur(0px)' }"
        :transition="transitions.fast"
    >
        {{ message }}
    </motion.span>
</template>
