<script setup lang="ts">
    import ModelLogo from '@components/ModelLogo.vue';
    import { computed } from 'vue';

    import claudeMark from '@/assets/logos/providers/claude.svg?url&no-inline';
    import { providerLogos } from '@/views/SettingsView/utils/providerLogos';

    const props = defineProps<{ name: string; modelId?: string; logo?: string }>();
    const claude = computed(() =>
        props.modelId ? /claude|anthropic/i.test(props.modelId) : props.logo === 'anthropic.png'
    );
</script>

<template>
    <span
        v-if="claude"
        aria-hidden="true"
        class="shrink-0 bg-brand-claude mask-contain mask-center mask-no-repeat"
        :class="modelId ? 'size-5' : 'size-6'"
        :style="{ maskImage: `url(${claudeMark})` }"
    />
    <ModelLogo v-else-if="modelId" :model-id="modelId" :name="name" size="sm" class="shrink-0" />
    <img
        v-else-if="logo && providerLogos[logo]"
        :src="providerLogos[logo]"
        alt=""
        class="size-6 shrink-0 rounded-badge object-contain"
    />
    <span v-else class="text-base font-semibold text-text-secondary">{{ name.charAt(0) }}</span>
</template>
