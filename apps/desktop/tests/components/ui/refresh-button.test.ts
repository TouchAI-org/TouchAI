import RefreshButton from '@components/ui/button/RefreshButton.vue';
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    for (const token of ['--motion-spinner-cycle', '--duration-quick-base', '--ease-smooth-out']) {
        document.documentElement.style.removeProperty(token);
    }
});

describe('given a refresh control with an ongoing operation', () => {
    it('user sees a busy control during loading and can activate refresh when it completes', async () => {
        const clicked = vi.fn();
        const view = mount(RefreshButton, {
            props: { label: 'Scan storage', loading: true, onClick: clicked },
        });
        expect(view.get('button').attributes('aria-label')).toBe('Scan storage');
        expect(view.get('button').attributes('aria-busy')).toBe('true');
        expect(view.get('button').element.disabled).toBe(true);
        await view.get('button').trigger('click');
        expect(clicked).not.toHaveBeenCalled();
        await view.setProps({ loading: false });
        expect(view.get('button').attributes('aria-busy')).toBe('false');
        expect(view.get('button').element.disabled).toBe(false);
        await view.get('button').trigger('click');
        expect(clicked).toHaveBeenCalledOnce();
        view.unmount();
    });

    it('user cannot refresh when another operation has disabled the control', async () => {
        const view = mount(RefreshButton, {
            props: { label: 'Refresh', loading: false, disabled: true },
        });
        expect(view.get('button').element.disabled).toBe(true);
        await view.setProps({ disabled: false });
        expect(view.get('button').element.disabled).toBe(false);
        view.unmount();
    });

    it('user gets no redundant hover label for a standard refresh icon unless a hint adds information', async () => {
        const view = mount(RefreshButton, {
            props: { label: 'Refresh', loading: false },
        });
        expect(view.get('button').attributes('title')).toBeUndefined();
        expect(view.get('button').attributes('aria-description')).toBeUndefined();

        await view.setProps({ hint: 'Model information updated 5 minutes ago' });
        expect(view.get('button').attributes('aria-description')).toBe(
            'Model information updated 5 minutes ago'
        );
        view.unmount();
    });

    it('user sees clockwise settling at completion and keeps the current angle when refreshing again', async () => {
        document.documentElement.style.setProperty('--motion-spinner-cycle', '800ms');
        document.documentElement.style.setProperty('--duration-quick-base', '150ms');
        document.documentElement.style.setProperty('--ease-smooth-out', 'ease-out');
        const animations: {
            frames: Keyframe[];
            options: KeyframeAnimationOptions;
            cancel: ReturnType<typeof vi.fn>;
            onfinish: unknown;
        }[] = [];
        const animate = vi.fn((frames: Keyframe[], options: KeyframeAnimationOptions) => {
            const animation = { frames, options, cancel: vi.fn(), onfinish: null };
            animations.push(animation);
            return animation;
        });
        const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
        Object.defineProperty(HTMLElement.prototype, 'animate', {
            configurable: true,
            value: animate,
        });
        const view = mount(RefreshButton, {
            props: { label: 'Refresh', loading: true },
            attachTo: document.body,
        });
        try {
            expect(animations[0]?.options.iterations).toBe(Infinity);
            view.get('span').element.style.transform = 'matrix(0.5,-0.8660254,0.8660254,0.5,0,0)';
            await view.setProps({ loading: false });
            const settling = animations.at(-1)!;
            const startAngle = Number(String(settling.frames[0]?.transform).match(/[\d.]+/)?.[0]);
            expect(startAngle).toBeCloseTo(300);
            expect(settling.frames[1]?.transform).toBe('rotate(360deg)');
            expect(settling.options.iterations).toBe(1);
            view.get('span').element.style.transform = 'matrix(0.8660254,-0.5,0.5,0.8660254,0,0)';
            await view.setProps({ loading: true });
            const resumed = animations.at(-1)!;
            expect(Number(String(resumed.frames[0]?.transform).match(/[\d.]+/)?.[0])).toBeCloseTo(
                330
            );
            expect(Number(String(resumed.frames[1]?.transform).match(/[\d.]+/)?.[0])).toBeCloseTo(
                690
            );
            expect(settling.cancel).toHaveBeenCalledOnce();
            view.unmount();
            expect(resumed.cancel).toHaveBeenCalledOnce();
        } finally {
            if (view.exists()) view.unmount();
            if (original) Object.defineProperty(HTMLElement.prototype, 'animate', original);
            else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
        }
    });
});
