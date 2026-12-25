import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

import ModelTypeIcons from '@/components/ModelTypeIcons.vue';
import { setLocale } from '@/i18n';

enableAutoUnmount(afterEach);

describe('given model type icons beside a model name', () => {
    it.each([
        ['zh-CN', ['聊天模型', '生图模型', '嵌入模型', '重排模型']],
        ['en-US', ['Chat model', 'Image generation model', 'Embedding model', 'Rerank model']],
    ] as const)(
        'user reads type icons in %s then receives full model-type explanations without a visible subtitle',
        (locale, descriptions) => {
            setLocale(locale);
            const wrapper = mount(ModelTypeIcons, {
                props: { types: ['chat', 'image', 'embedding', 'rerank'] },
            });

            expect(
                wrapper.findAll('[role="img"]').map((icon) => icon.attributes('aria-description'))
            ).toEqual(descriptions);
            expect(wrapper.text()).toBe('');
        }
    );

    it('user given a plain presentation then renders only the icon without a badge surface', () => {
        const wrapper = mount(ModelTypeIcons, {
            props: { types: [], plain: true },
        });

        expect(wrapper.find('[data-model-type-icon]').exists()).toBe(true);
        expect(wrapper.find('[data-slot="badge"]').exists()).toBe(false);
    });
});
