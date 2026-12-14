import { IMAGE_SIZE_PRESETS } from '@touchai/models/catalog';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick, ref } from 'vue';

import ImageSettingsPanel from '@/views/SearchView/components/ImageSettingsPanel.vue';

const controls = {
    edit: true,
    mask: false,
    size: true,
    quality: true,
    maxCount: 3,
};

let wrapper: VueWrapper | undefined;

afterEach(() => {
    wrapper?.unmount();
    wrapper = undefined;
    document.body.replaceChildren();
});

function mountPanel(compact = false) {
    wrapper = mount(
        {
            components: { ImageSettingsPanel },
            setup() {
                const draft = ref({});
                return { controls, draft, compact };
            },
            template: `
                <ImageSettingsPanel
                    ref="panel"
                    v-model="draft"
                    :controls="controls"
                    :compact="compact"
                    :max-height="320"
                />
            `,
        },
        { attachTo: document.body }
    );
    return wrapper;
}

function panel() {
    return wrapper!.getComponent(ImageSettingsPanel);
}

function focusPanel() {
    (panel().vm as unknown as { focus: () => void }).focus();
}

function groups() {
    return wrapper!.findAll('[role="radiogroup"]');
}

function checked(groupIndex: number) {
    return groups()[groupIndex]!.get('[role="radio"][aria-checked="true"]');
}

function slot(groupIndex: number, offset: number) {
    return groups()[groupIndex]!.get(`[data-wheel-offset="${offset}"]`);
}

function slots(groupIndex: number) {
    return groups()[groupIndex]!.findAll('[data-wheel-offset]');
}

async function press(target: Element, key: string) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    await flushPromises();
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return event;
}

describe('given the image parameter panel has several rows', () => {
    it('user sees the current choice highlighted in the centre of each wheel', () => {
        mountPanel();

        expect(groups()).toHaveLength(3);
        for (const [index, group] of groups().entries()) {
            const selected = checked(index);
            expect(slots(index)).toHaveLength(5);
            expect(selected.attributes('aria-checked')).toBe('true');
            expect(selected.classes()).toContain('data-[state=checked]:text-sm');
            expect(selected.classes()).not.toContain('data-[state=checked]:bg-row-selected');
            expect(slot(index, 0)!.attributes('style')).toContain('translateX(0px)');
            expect(slot(index, 0)!.attributes('style')).toContain('filter: blur(0px)');
            expect(slot(index, 0)!.attributes('style')).toContain('opacity: 1');
            expect(slot(index, 0)!.attributes('style')).toContain(
                '--wheel-item-font-size: var(--text-sm)'
            );
            expect(slot(index, 0)!.attributes('style')).not.toContain('scale');
            expect(slot(index, 0)!.attributes('style')).not.toContain('rotateY');
            expect(slot(index, -1)!.attributes('style')).toContain('translateX(-36px)');
            expect(slot(index, -1)!.attributes('style')).toContain('filter: blur(0.35px)');
            expect(slot(index, -1)!.attributes('style')).toContain('opacity: 0.62');
            expect(slot(index, -1)!.attributes('style')).toContain(
                '--wheel-item-font-size: var(--text-xs)'
            );
            expect(slot(index, 1)!.attributes('style')).toContain('translateX(36px)');
            expect(slot(index, -2)!.attributes('style')).toContain('translateX(-72px)');
            expect(slot(index, -2)!.attributes('style')).toContain('filter: blur(2px)');
            expect(slot(index, -2)!.attributes('style')).toContain('opacity: 0.18');
            expect(slot(index, -2)!.attributes('style')).toContain(
                '--wheel-item-font-size: var(--text-caption)'
            );
            expect(slot(index, 2)!.attributes('style')).toContain('translateX(72px)');
            expect(group.findAll('[role="radio"]')).toHaveLength(
                group.findAll('[data-image-choice-item]').length
            );
        }
    });

    it.each([false, true])(
        'user sees no row persistently highlighted before entering when compact mode is %s',
        (compact) => {
            mountPanel(compact);

            expect(wrapper!.findAll('[data-slot="result-item"].bg-row-active')).toHaveLength(0);
        }
    );

    it('user keeps ordinary pointer hover from locking a row highlight', async () => {
        mountPanel();
        const row = wrapper!.findAll('[data-slot="result-item"]')[1]!;

        await row.trigger('mouseenter');
        await row.trigger('mouseleave');

        expect(row.classes()).not.toContain('bg-row-active');
    });

    it.each([false, true])(
        'user clears the focused row highlight when returning to the editor while compact mode is %s',
        async (compact) => {
            mountPanel(compact);
            focusPanel();
            await nextTick();
            expect(wrapper!.findAll('[data-slot="result-item"].bg-row-active')).toHaveLength(1);

            const editor = document.createElement('textarea');
            document.body.append(editor);
            editor.focus();
            await nextTick();

            expect(document.activeElement).toBe(editor);
            expect(wrapper!.findAll('[data-slot="result-item"].bg-row-active')).toHaveLength(0);
        }
    );

    it('user sees parameter rows at the same scale as the file and skill panels', () => {
        mountPanel();

        expect(wrapper!.get('[data-slot="result-item"]').classes()).toContain('h-12');
        expect(wrapper!.get('[data-slot="result-item-label"]').classes()).toContain('text-sm');
        expect(checked(0).classes()).toContain('text-sm');
    });

    it('user sees the parameter rows size to their content without a measured viewport', () => {
        mountPanel();

        const viewport = wrapper!.get('[data-slot="result-panel-viewport"]');
        expect(viewport.classes()).toContain('flex-none');
        expect(viewport.classes()).not.toContain('flex-1');
    });

    it('user sees a smaller parameter wheel when the conversation is open', () => {
        wrapper = mount(
            {
                components: { ImageSettingsPanel },
                setup() {
                    const draft = ref({});
                    return { controls, draft };
                },
                template: `
                    <ImageSettingsPanel
                        v-model="draft"
                        :controls="controls"
                        :compact="true"
                        :max-height="320"
                    />
                `,
            },
            { attachTo: document.body }
        );

        expect(wrapper.get('[data-slot="result-panel"]').classes()).toContain('composer-panel');
        expect(wrapper.get('[data-slot="result-item"]').classes()).toContain('h-8');
        expect(wrapper.get('[data-image-choice-window]').classes()).toContain('w-40');
        expect(slot(0, 1)!.attributes('style')).toContain('translateX(32px)');
        expect(slot(0, 1)!.attributes('style')).toContain(
            '--wheel-item-font-size: var(--text-caption)'
        );
    });

    it('user sees five balanced slots when a wheel has two options', () => {
        wrapper = mount(
            {
                components: { ImageSettingsPanel },
                setup() {
                    const draft = ref({});
                    return { controls: { ...controls, maxCount: 2 }, draft };
                },
                template: `
                    <ImageSettingsPanel
                        v-model="draft"
                        :controls="controls"
                        :max-height="320"
                    />
                `,
            },
            { attachTo: document.body }
        );

        expect(slots(2)).toHaveLength(5);
        expect([-2, -1, 0, 1, 2].map((offset) => slot(2, offset)!.text())).toEqual([
            '1',
            '2',
            '1',
            '2',
            '1',
        ]);
        expect(slot(2, 0)!.attributes('style')).toContain('opacity: 1');
        expect(slot(2, -1)!.attributes('style')).toContain('opacity: 0.62');
        expect(slot(2, -2)!.attributes('style')).toContain('opacity: 0.18');
    });

    it('user sees every mainstream ratio when the selected model supports custom sizes', () => {
        wrapper = mount(
            {
                components: { ImageSettingsPanel },
                setup() {
                    const draft = ref({});
                    return { controls: { ...controls, customSizes: true }, draft };
                },
                template: `
                    <ImageSettingsPanel
                        v-model="draft"
                        :controls="controls"
                        :max-height="320"
                    />
                `,
            },
            { attachTo: document.body }
        );

        const ratioOptions = groups()[0]!.findAll('[role="radio"]');
        expect(ratioOptions).toHaveLength(IMAGE_SIZE_PRESETS.length + 1);
        expect(ratioOptions.slice(1).map((option) => option.attributes('aria-label'))).toEqual(
            IMAGE_SIZE_PRESETS.map(({ label }) => label)
        );
    });

    it('user sees ten count choices when the selected model supports a ten-image batch', () => {
        wrapper = mount(
            {
                components: { ImageSettingsPanel },
                setup() {
                    const draft = ref({});
                    return { controls: { ...controls, maxCount: 10 }, draft };
                },
                template: `
                    <ImageSettingsPanel
                        v-model="draft"
                        :controls="controls"
                        :max-height="320"
                    />
                `,
            },
            { attachTo: document.body }
        );

        expect(groups()[2]!.findAll('[role="radio"]')).toHaveLength(10);
    });

    it('user moves between parameter rows with the up and down keys', async () => {
        mountPanel();
        focusPanel();
        expect(document.activeElement).toBe(checked(0).element);

        await press(document.activeElement!, 'ArrowDown');
        expect(document.activeElement).toBe(checked(1).element);
        expect(
            wrapper!
                .get('[data-slot="result-item"].bg-row-active')
                .attributes('data-image-choice-row')
        ).toBe('quality');

        await press(document.activeElement!, 'ArrowDown');
        expect(document.activeElement).toBe(checked(2).element);

        await press(document.activeElement!, 'ArrowDown');
        expect(document.activeElement).toBe(checked(2).element);

        await press(document.activeElement!, 'ArrowUp');
        expect(document.activeElement).toBe(checked(1).element);
    });

    it('user leaves the parameter rows upward from the first row', async () => {
        mountPanel();
        focusPanel();

        await press(document.activeElement!, 'ArrowUp');
        expect(panel().emitted('leave')).toEqual([[-1]]);
        expect(document.activeElement).toBe(checked(0).element);

        panel().vm.enter(1);
        await press(document.activeElement!, 'ArrowDown');
        await press(document.activeElement!, 'ArrowDown');

        expect(panel().emitted('leave')).toEqual([[-1]]);
        expect(document.activeElement).toBe(checked(2).element);

        await press(document.activeElement!, 'ArrowDown');

        expect(panel().emitted('leave')).toEqual([[-1]]);
        expect(document.activeElement).toBe(checked(2).element);
    });

    it('user leaves the parameter rows downward from the last row when the conversation is open', async () => {
        wrapper = mount(
            {
                components: { ImageSettingsPanel },
                setup() {
                    const draft = ref({});
                    return { controls, draft };
                },
                template: `
                    <ImageSettingsPanel
                        ref="panel"
                        v-model="draft"
                        :controls="controls"
                        :exit-direction="1"
                        :max-height="320"
                    />
                `,
            },
            { attachTo: document.body }
        );
        focusPanel();

        await press(document.activeElement!, 'ArrowUp');
        expect(panel().emitted('leave')).toBeUndefined();

        await press(document.activeElement!, 'ArrowDown');
        await press(document.activeElement!, 'ArrowDown');
        expect(document.activeElement).toBe(checked(2).element);

        await press(document.activeElement!, 'ArrowDown');
        expect(panel().emitted('leave')).toEqual([[1]]);
        expect(document.activeElement).toBe(checked(2).element);
    });

    it('user does not bounce back into the rows while holding the up key', async () => {
        mountPanel();
        focusPanel();

        const event = new KeyboardEvent('keydown', {
            key: 'ArrowUp',
            bubbles: true,
            cancelable: true,
            repeat: true,
        });
        document.activeElement!.dispatchEvent(event);
        await flushPromises();

        expect(panel().emitted('leave')).toBeUndefined();
    });

    it('user clicks a parameter row and then controls it with the keyboard', async () => {
        mountPanel();
        const rows = wrapper!.findAll('[data-slot="result-item"]');

        await rows[1]!.trigger('click');

        expect(document.activeElement).toBe(checked(1).element);
        expect(rows[1]!.classes()).toContain('bg-row-active');

        await press(document.activeElement!, 'ArrowDown');

        expect(document.activeElement).toBe(checked(2).element);
        expect(rows[2]!.classes()).toContain('bg-row-active');
    });

    it('user changes the focused row with the left and right keys', async () => {
        mountPanel();
        focusPanel();

        const ratio = groups()[0]!;
        expect(checked(0).attributes('aria-label')).toBe('自动');

        await press(document.activeElement!, 'ArrowRight');

        expect(ratio.get('[role="radio"][aria-checked="true"]').attributes('aria-label')).toBe(
            '1:1'
        );
        expect(slot(0, 0)!.attributes('style')).toContain('filter: blur(0px)');
        expect(slot(0, -1)!.attributes('style')).toContain('translateX(-36px)');
        expect(document.activeElement).toBe(
            ratio.get('[role="radio"][aria-checked="true"]').element
        );

        await press(document.activeElement!, 'ArrowLeft');

        expect(ratio.get('[role="radio"][aria-checked="true"]').attributes('aria-label')).toBe(
            '自动'
        );
        expect(slot(0, 0)!.attributes('style')).toContain('filter: blur(0px)');
        expect(slot(0, 1)!.attributes('style')).toContain('translateX(36px)');
    });
});
