<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiMorphSurface',
    });

    import { useMotion } from '@composables/useMotion';
    import { AnimatePresence, motion } from 'motion-v';
    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * Continuous Paper Craft in-place morphing surface (DESIGN.md § 6.3).
     * Encapsulates the staged arrival/exit choreography from SearchProviderCard
     * so cards, inline editors, and inspectors morph smoothly without context loss.
     */
    const props = withDefaults(
        defineProps<{
            expanded: boolean;
            class?: HTMLAttributes['class'];
        }>(),
        {
            class: '',
        }
    );

    const { choreography } = useMotion();
</script>

<template>
    <motion.div
        layout
        data-slot="morph-surface"
        :data-expanded="expanded"
        :transition="choreography.surface"
        :class="
            cn(
                'hairline relative min-w-0 overflow-hidden rounded-card bg-surface-floating',
                props.class
            )
        "
    >
        <slot name="header" :expanded="expanded" :choreography="choreography" />
        <AnimatePresence mode="popLayout" :initial="false">
            <motion.div
                v-if="!expanded"
                key="summary"
                :initial="{ opacity: 0, y: -4 }"
                :animate="{ opacity: 1, y: 0 }"
                :exit="{ opacity: 0, y: -4, transition: choreography.contentExit }"
                :transition="choreography.contentEnter"
            >
                <slot name="summary" />
            </motion.div>
            <motion.div
                v-else
                key="detail"
                :initial="{ opacity: 0, y: 8 }"
                :animate="{ opacity: 1, y: 0 }"
                :exit="{ opacity: 0, y: 8, transition: choreography.contentExit }"
                :transition="choreography.fieldsEnter"
            >
                <slot name="detail" />
            </motion.div>
        </AnimatePresence>
    </motion.div>
</template>
