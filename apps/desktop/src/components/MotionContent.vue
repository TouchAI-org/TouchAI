<script setup lang="ts">
    import { useContentMotion } from '@composables/useContentMotion';
    import { useMotion } from '@composables/useMotion';
    import { motion } from 'motion-v';
    import { onBeforeUnmount, onMounted, ref } from 'vue';

    const props = withDefaults(
        defineProps<{
            contentKey?: string | number | null;
            resize?: boolean;
        }>(),
        { contentKey: null, resize: false }
    );
    const vContentMotion = useContentMotion();
    const { transitions } = useMotion();
    const content = ref<HTMLElement>();
    const height = ref<number | 'auto'>('auto');
    let observer: ResizeObserver | undefined;
    onMounted(() => {
        if (!props.resize || !content.value || typeof ResizeObserver === 'undefined') return;
        observer = new ResizeObserver(([entry]) => {
            if (entry) height.value = entry.contentRect.height;
        });
        observer.observe(content.value);
    });
    onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
    <motion.div :initial="false" :animate="resize ? { height } : {}" :transition="transitions.fast">
        <div ref="content" v-content-motion="contentKey" class="flow-root"><slot /></div>
    </motion.div>
</template>
