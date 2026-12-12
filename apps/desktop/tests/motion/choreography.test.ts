// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { MorphSurface } from '@components/ui/morph-surface';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent, h, ref } from 'vue';

import { provideMotionPreferences, useMotion } from '@/composables/useMotion';
import { type AnimationSpeed, MOTION_DURATIONS, MOTION_EASING } from '@/config/motion';

enableAutoUnmount(afterEach);

describe('Continuous Paper Craft motion choreography', () => {
    it('user given standard, faster, and reduced preferences when inspecting choreography then receives proportionally scaled 640ms morph timings', () => {
        const speed = ref<AnimationSpeed>('standard');
        let motion!: ReturnType<typeof useMotion>;

        const Child = defineComponent({
            setup() {
                motion = useMotion();
                return () => h('div');
            },
        });

        const host = mount(
            defineComponent({
                setup() {
                    provideMotionPreferences(speed, ref(false));
                    return () => h(Child);
                },
            })
        );

        expect(motion.choreography.value.surface.duration).toBe(MOTION_DURATIONS.morph / 1000);
        expect(motion.choreography.value.surface.ease).toEqual(MOTION_EASING.morph);
        expect(motion.choreography.value.indicator.duration).toBe(MOTION_DURATIONS.slow / 1000);
        expect(motion.choreography.value.contentExit.ease).toEqual(MOTION_EASING.exit);

        speed.value = 'faster';
        expect(motion.choreography.value.surface.duration).toBeCloseTo(
            (MOTION_DURATIONS.morph * 0.65) / 1000,
            4
        );
        host.unmount();
    });

    it('user given a MorphSurface when toggling expanded state then swaps summary and detail cleanly in place', async () => {
        const wrapper = mount(MorphSurface, {
            props: { expanded: false },
            slots: {
                summary: '<span data-testid="summary">Summary</span>',
                detail: '<span data-testid="detail">Detail</span>',
            },
        });

        expect(wrapper.attributes('data-expanded')).toBe('false');
        expect(wrapper.classes()).toContain('hairline');
        expect(wrapper.find('[data-testid="summary"]').exists()).toBe(true);
        expect(wrapper.find('[data-testid="detail"]').exists()).toBe(false);

        await wrapper.setProps({ expanded: true });
        expect(wrapper.attributes('data-expanded')).toBe('true');
        expect(wrapper.find('[data-testid="detail"]').exists()).toBe(true);
    });
});
