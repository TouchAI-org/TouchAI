<script setup lang="ts">
    import AppUpdateRequiredGate from '@components/AppUpdateRequiredGate.vue';
    import ScrollbarHost from '@components/ui/scroll-area/ScrollbarHost.vue';
    import { Sonner } from '@components/ui/sonner';
    import NativeTooltipHost from '@components/ui/tooltip/NativeTooltipHost.vue';
    import { MotionConfig } from 'motion-v';
    import { storeToRefs } from 'pinia';
    import { TooltipProvider } from 'reka-ui';
    import { computed, onMounted, onUnmounted } from 'vue';

    import { getWindowLabel } from '@/app/api/windows/runtime';
    import { provideMotionPreferences } from '@/composables/useMotion';
    import { useOperationPrivacyApproval } from '@/composables/useOperationPrivacyApproval';
    import { useSettingsStore } from '@/stores/settings';
    import { installAutoHideScrollbars } from '@/utils/autoHideScrollbars';

    let stopAutoHideScrollbars: (() => void) | undefined;
    if (getWindowLabel() === 'main') useOperationPrivacyApproval();
    onMounted(() => {
        stopAutoHideScrollbars = installAutoHideScrollbars(document);
    });
    onUnmounted(() => stopAutoHideScrollbars?.());

    const { animationSpeed, automaticallyReduceMotion, initialized } =
        storeToRefs(useSettingsStore());
    provideMotionPreferences(
        animationSpeed,
        computed(() => initialized.value && automaticallyReduceMotion.value),
        // The main renderer prepares while hidden; its lifecycle reports the first native show.
        getWindowLabel() !== 'main'
    );
</script>

<template>
    <!-- motion-v caches this option on mount. Reactive useMotion transitions own reduction
         and recovery, including layout, so existing elements never need to remount. -->
    <MotionConfig reduced-motion="never">
        <TooltipProvider :delay-duration="500" :skip-delay-duration="400">
            <router-view />
            <AppUpdateRequiredGate />
            <Sonner />
            <NativeTooltipHost />
            <ScrollbarHost />
        </TooltipProvider>
    </MotionConfig>
</template>
