<!--
  Ported from registry/default/ask-user-questions.tsx (ShortcutChip subcomponent).
-->

<template>
    <Keycap :tone="tone === 'inverted' ? 'inverted' : 'neutral'" size="md" aria-hidden="true">
        <slot />
    </Keycap>
</template>

<script setup lang="ts">
    import { Keycap } from '@/components/ui/keycap';

    interface Props {
        tone?: 'muted' | 'inverted';
    }

    withDefaults(defineProps<Props>(), { tone: 'muted' });
</script>
