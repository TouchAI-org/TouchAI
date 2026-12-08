<!-- Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/views/SearchView/components/AskUser/parts/ShortcutChip.vue -->
<!--
  Ported from registry/default/ask-user-questions.tsx (ShortcutChip subcomponent).
-->

<template>
    <Badge
        as="kbd"
        variant="shortcut"
        aria-hidden
        class="min-w-7 rounded-control"
        :class="tone === 'inverted' ? 'bg-keycap-inverse text-text-inverse' : 'bg-surface-neutral'"
    >
        <slot />
    </Badge>
</template>

<script setup lang="ts">
    import { Badge } from '@/components/ui/badge';

    interface Props {
        tone?: 'muted' | 'inverted';
    }

    withDefaults(defineProps<Props>(), { tone: 'muted' });
</script>
