<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3. -->

<script setup lang="ts">
    import { type Component, computed } from 'vue';

    import IconLoader from '~icons/lucide/loader-circle';
    import IconRotateCcw from '~icons/lucide/rotate-ccw';

    const props = defineProps<{ name: string }>();
    const iconComponent = computed<Component>(() =>
        props.name === 'rotate-ccw' ? IconRotateCcw : IconLoader
    );
</script>

<template>
    <component :is="iconComponent" class="app-icon" v-bind="$attrs" />
</template>
