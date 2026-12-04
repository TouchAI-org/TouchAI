<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<script setup lang="ts">
    defineProps<{ active?: boolean }>();
</script>

<template>
    <span :class="{ 't-text-shimmer': active }"><slot /></span>
</template>
