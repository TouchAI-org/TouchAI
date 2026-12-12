import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ImageGeneration from '@/components/ui/image-generation/ImageGeneration.vue';
import { setLocale } from '@/i18n';

enableAutoUnmount(afterEach);
beforeEach(() => {
    setLocale('zh-CN');
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('given a reserved generated-image surface', () => {
    it('user receives queued then active then completed media and retains the same canvas and image', async () => {
        const wrapper = mount(ImageGeneration, {
            props: { status: 'queued', showStatus: false },
            slots: { default: '<img src="/fixture.png" alt="A kitten" />' },
        });
        const canvas = wrapper.get('[data-image-generation-canvas]').element;
        const image = wrapper.get('img').element;
        expect(wrapper.attributes('aria-busy')).toBe('true');
        expect(wrapper.get('[data-image-generation-canvas]').classes().sort())
            .toMatchInlineSnapshot(`
          [
            "bg-card-sunken",
            "isolate",
            "overflow-hidden",
            "relative",
            "rounded-panel",
            "w-full",
          ]
        `);
        await wrapper.setProps({ status: 'generating' });
        expect(wrapper.get('[role="status"]').classes()).toContain('sr-only');
        await wrapper.setProps({ status: 'complete' });
        expect(wrapper.get('[data-image-generation-canvas]').element).toBe(canvas);
        expect(wrapper.get('img').element).toBe(image);
        expect(wrapper.attributes('aria-busy')).toBe('false');
        expect(wrapper.find('canvas').exists()).toBe(false);
    });

    it('user completes a fast image without flashing loading dots or running a reveal', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(1_000);
        const wrapper = mount(ImageGeneration, {
            props: { status: 'generating', showStatus: false },
            slots: { default: '<img src="/fixture.png" alt="A kitten" />' },
        });

        await vi.advanceTimersByTimeAsync(299);
        expect(wrapper.find('[data-dither-field]').exists()).toBe(false);
        await wrapper.setProps({ status: 'complete' });

        expect(wrapper.get('[data-slot="image-generation"]').attributes('data-state')).toBe(
            'complete'
        );
        expect(wrapper.find('[data-dither-field]').exists()).toBe(false);
        expect(wrapper.find('[data-image-reveal]').exists()).toBe(false);
    });

    it('user sees the loading pattern stop in place with an error and retry option', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(1_000);
        const wrapper = mount(ImageGeneration, {
            props: { status: 'generating', showStatus: false, retryable: true },
        });

        await vi.advanceTimersByTimeAsync(301);
        expect(wrapper.find('[data-dither-field]').exists()).toBe(true);
        await wrapper.setProps({ status: 'error', statusText: '图片生成失败' });

        expect(wrapper.find('[data-dither-field]').exists()).toBe(true);
        expect(wrapper.get('[data-image-generation-canvas] p').text()).toBe('图片生成失败');
        expect(wrapper.get('button[aria-label="重试"]')).toBeTruthy();
    });

    it('user sees the chosen pattern remain beneath the decoded image reveal', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        const wrapper = mount(ImageGeneration, {
            props: { status: 'generating', showStatus: false, activityInCanvas: true },
            global: {
                stubs: {
                    ImageRevealCanvas: { template: '<canvas data-image-reveal />' },
                },
            },
        });

        await vi.advanceTimersByTimeAsync(301);
        expect(wrapper.find('[data-dither-field]').exists()).toBe(true);
        await wrapper.setProps({ status: 'complete' });

        expect(wrapper.find('[data-image-reveal]').exists()).toBe(true);
        expect(wrapper.find('[data-dither-field]').exists()).toBe(true);
        expect(wrapper.find('.t-text-shimmer').text()).toBe('图片已生成');
    });

    it('user receives an image failure then sees small serif text inside the canvas and retries through the shared icon', async () => {
        const wrapper = mount(ImageGeneration, {
            props: { status: 'generating', showStatus: false, retryable: true },
        });
        const canvas = wrapper.get('[data-image-generation-canvas]').element;
        await wrapper.setProps({ status: 'error', statusText: '图片生成失败' });
        const error = wrapper.get('[data-image-generation-canvas] p');
        expect(error.text()).toBe('图片生成失败');
        expect(error.classes().sort()).toMatchInlineSnapshot(`
          [
            "absolute",
            "break-words",
            "flex",
            "font-serif",
            "inset-0",
            "items-center",
            "justify-center",
            "leading-relaxed",
            "px-4",
            "text-caption",
            "text-center",
            "text-message-muted",
          ]
        `);
        expect(wrapper.get('[role="status"]').classes()).toContain('sr-only');
        const retry = wrapper.get('button[aria-label="重试"]');
        expect(retry.text()).toBe('');
        await retry.trigger('click');
        expect(wrapper.emitted('retry')).toEqual([[]]);
        expect(wrapper.get('[data-image-generation-canvas]').element).toBe(canvas);
    });
});
