<script setup lang="ts">
    import { motion } from 'motion-v';
    import { computed, type CSSProperties, onScopeDispose, shallowRef, watch } from 'vue';

    import ActionButton from '@/components/ActionButton.vue';
    import AppIcon from '@/components/AppIcon.vue';
    import { useMotion } from '@/composables/useMotion';
    import { t } from '@/i18n';

    import DitherField from './DitherField.vue';
    import {
        createImageEffectProfile,
        type ImageEffectProfile,
        randomImageEffectSeed,
    } from './effects';
    import ImageRevealCanvas from './ImageRevealCanvas.vue';

    const props = withDefaults(
        defineProps<{
            status?: 'queued' | 'generating' | 'refining' | 'complete' | 'error';
            label?: string;
            prompt?: string;
            resolution?: string;
            aspectRatio?: CSSProperties['aspectRatio'];
            size?: 'compact' | 'fluid';
            interactive?: boolean;
            statusText?: string;
            showStatus?: boolean;
            activityInCanvas?: boolean;
            mediaLoading?: boolean;
            retryable?: boolean;
        }>(),
        {
            status: 'generating',
            label: undefined,
            prompt: undefined,
            resolution: undefined,
            statusText: undefined,
            aspectRatio: '1 / 1',
            size: 'compact',
            interactive: true,
            showStatus: true,
            mediaLoading: false,
        }
    );
    const emit = defineEmits<{ retry: [] }>();
    const { reducedMotion, windowVisible, transitions } = useMotion();
    const active = computed(
        () => !props.mediaLoading && ['queued', 'generating', 'refining'].includes(props.status)
    );
    const showDither = shallowRef(false);
    const revealActive = shallowRef(false);
    const effectProfile = shallowRef<ImageEffectProfile>(
        createImageEffectProfile(randomImageEffectSeed())
    );
    const fastCompletion = shallowRef(false);
    let startedAt: number | null = null;
    let appearanceTimer = 0;
    let visibilityTimer = 0;

    function clearTimers() {
        window.clearTimeout(appearanceTimer);
        window.clearTimeout(visibilityTimer);
    }

    watch(
        () => props.status,
        (status, previous) => {
            const wasActive = previous
                ? ['queued', 'generating', 'refining'].includes(previous)
                : false;
            const wasGenerating = previous ? ['generating', 'refining'].includes(previous) : false;
            const isGenerating = ['generating', 'refining'].includes(status);

            if (status === 'queued' && !wasActive) {
                clearTimers();
                if (previous && previous !== 'queued')
                    effectProfile.value = createImageEffectProfile(randomImageEffectSeed());
                startedAt = null;
                showDither.value = false;
                revealActive.value = false;
                fastCompletion.value = false;
                return;
            }

            if (isGenerating && !wasGenerating) {
                clearTimers();
                if (previous && previous !== 'queued')
                    effectProfile.value = createImageEffectProfile(randomImageEffectSeed());
                startedAt = performance.now();
                showDither.value = false;
                revealActive.value = false;
                fastCompletion.value = false;
                appearanceTimer = window.setTimeout(() => {
                    if (['generating', 'refining'].includes(props.status)) showDither.value = true;
                }, 300);
                return;
            }

            if (status === 'complete' && wasActive) {
                clearTimers();
                const elapsed = startedAt === null ? 0 : performance.now() - startedAt;
                fastCompletion.value = elapsed < 300;
                showDither.value = false;
                if (!reducedMotion.value && !fastCompletion.value) {
                    showDither.value = true;
                    revealActive.value = true;
                    visibilityTimer = window.setTimeout(
                        () => (revealActive.value = false),
                        effectProfile.value.duration + 250
                    );
                }
                return;
            }

            if (status === 'error') {
                clearTimers();
                revealActive.value = false;
            }
        },
        { immediate: true }
    );
    watch(reducedMotion, (reduce) => {
        if (reduce) revealActive.value = false;
    });
    onScopeDispose(clearTimers);

    const visibleStatus = computed(
        () => props.showStatus && !props.mediaLoading && props.status !== 'error'
    );
    const text = computed(() => props.statusText ?? t(`imageGeneration.${props.status}`));
    const mediaState = computed(() => {
        const states = {
            queued: { filter: 'blur(4px) saturate(0.75)', opacity: 0, scale: 1.02 },
            generating: { filter: 'blur(3px) saturate(0.85)', opacity: 0, scale: 1.015 },
            refining: { filter: 'blur(1.5px) saturate(0.95)', opacity: 0.62, scale: 1.005 },
            complete: { filter: 'blur(0px) saturate(1)', opacity: 1, scale: 1 },
            error: { filter: 'blur(2px) saturate(0.5)', opacity: 0.28, scale: 1 },
        };
        const state = states[props.status];
        return reducedMotion.value ? { ...state, filter: 'none', scale: 1 } : state;
    });
    const mediaTransition = computed(() =>
        fastCompletion.value || reducedMotion.value
            ? { type: 'tween' as const, duration: 0.2, ease: 'easeOut' as const }
            : transitions.value.slow
    );
    const ditherVisible = computed(
        () =>
            !props.mediaLoading &&
            showDither.value &&
            (active.value || props.status === 'error' || revealActive.value)
    );
    const ditherOpacity = computed(() =>
        !ditherVisible.value
            ? 0
            : props.status === 'error'
              ? 0.2
              : props.status === 'refining' || revealActive.value
                ? 0.48
                : 1
    );
</script>

<template>
    <div
        data-slot="image-generation"
        :data-state="status"
        :data-media-loading="mediaLoading || undefined"
        :aria-busy="active || mediaLoading"
        class="w-full font-serif"
        :class="{ 'max-w-52': size === 'compact' }"
    >
        <div
            data-image-generation-canvas
            :role="active || !$slots.default ? 'img' : undefined"
            :aria-label="active || !$slots.default ? (label ?? text) : undefined"
            :style="{ aspectRatio }"
            class="relative isolate w-full overflow-hidden rounded-panel bg-card-sunken"
        >
            <motion.div
                :initial="false"
                :animate="mediaState"
                :transition="mediaTransition"
                :inert="revealActive"
                :data-image-generation-content="true"
                :data-revealing="revealActive"
                :style="{ visibility: revealActive || mediaLoading ? 'hidden' : undefined }"
                class="absolute inset-0"
            >
                <slot />
            </motion.div>
            <motion.div
                :initial="false"
                :animate="{ opacity: ditherOpacity }"
                :transition="transitions.slow"
                aria-hidden="true"
                class="absolute inset-0 bg-card-sunken"
                :class="{ 'pointer-events-none': !ditherVisible }"
            >
                <DitherField
                    v-if="ditherVisible"
                    :interactive="interactive"
                    :paused="status === 'error' || reducedMotion"
                    :profile="effectProfile"
                />
            </motion.div>
            <div
                v-if="mediaLoading"
                data-image-loading
                aria-hidden="true"
                class="absolute inset-0 animate-pulse bg-muted"
            />
            <ImageRevealCanvas
                v-if="revealActive"
                :profile="effectProfile"
                @settled="revealActive = false"
            />
            <span
                v-if="resolution"
                data-image-resolution-badge
                class="pointer-events-none absolute top-2 right-2 rounded-full bg-background/75 px-2 py-0.5 font-mono text-caption text-muted-foreground tabular-nums"
            >
                {{ resolution }}
            </span>
            <p
                v-if="status === 'error'"
                aria-hidden="true"
                class="absolute inset-0 flex items-center justify-center px-4 text-center font-serif text-caption leading-relaxed break-words text-message-muted"
            >
                {{ text }}
            </p>
            <span
                v-if="activityInCanvas && (active || revealActive)"
                aria-hidden="true"
                class="pointer-events-none absolute inset-x-3 bottom-2.5 truncate text-center font-serif text-caption text-message-muted"
            >
                <span class="t-text-shimmer">{{ text }}</span>
            </span>
            <slot name="overlay" />
        </div>
        <div :class="{ 'mt-3 text-left': visibleStatus || prompt }">
            <div
                role="status"
                aria-live="polite"
                :class="[
                    visibleStatus
                        ? 'flex min-h-5 items-center gap-2 text-sm font-medium'
                        : 'sr-only',
                    status === 'error' ? 'text-text-danger' : 'text-foreground',
                ]"
            >
                <AppIcon
                    v-if="visibleStatus && !active"
                    name="check"
                    class="size-3.5 shrink-0"
                    aria-hidden="true"
                />
                <span
                    v-else-if="visibleStatus"
                    aria-hidden="true"
                    data-dither-mark
                    :data-animated="!reducedMotion && windowVisible"
                    class="grid size-3.5 shrink-0 grid-cols-2 place-items-center gap-0.5"
                >
                    <span
                        v-for="index in 4"
                        :key="index"
                        class="size-1 rounded-micro bg-current"
                        :class="{ 'opacity-55': index === 2 || index === 3 }"
                    />
                </span>
                <span>{{ text }}</span>
            </div>
            <p v-if="prompt" class="mt-0.5 truncate text-xs text-muted-foreground">{{ prompt }}</p>
        </div>
        <div v-if="status === 'error' && retryable" class="mt-3 flex items-center gap-1">
            <ActionButton
                icon="refresh"
                :aria-label="t('common.retry')"
                :handler="() => emit('retry')"
            />
        </div>
    </div>
</template>

<style scoped>
    [data-image-generation-content][data-revealing='true'] :deep(img) {
        pointer-events: none;
    }

    [data-dither-mark][data-animated='true'] {
        animation: dither-turn var(--motion-loading-cycle) var(--ease-in-out) infinite;
    }

    @keyframes dither-turn {
        to {
            transform: rotate(360deg);
        }
    }
</style>
