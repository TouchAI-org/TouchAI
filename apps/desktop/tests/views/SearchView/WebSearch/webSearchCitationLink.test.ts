import { mount } from '@vue/test-utils';
import type { LinkNodeProps } from 'markstream-vue';
import { describe, expect, it } from 'vitest';

import WebSearchCitationLink from '@/views/SearchView/components/WebSearch/WebSearchCitationLink.vue';

function link(href: string) {
    const children = [
        {
            type: 'strong',
            raw: '**Official**',
            children: [{ type: 'text', content: 'Official', raw: 'Official' }],
        },
        { type: 'text', content: ' documentation', raw: ' documentation' },
    ];
    const node: LinkNodeProps['node'] = {
        type: 'link',
        href,
        title: null,
        raw: `[**Official** documentation](${href})`,
        text: 'Official documentation',
        children,
    };
    return mount(WebSearchCitationLink, {
        props: {
            indexKey: 'link',
            node,
        },
    });
}

describe('user reads ordinary links alongside citations', () => {
    it('user given an external link when reading then sees an icon and formatted title', () => {
        const wrapper = link('https://example.com/docs');

        expect(wrapper.find('[data-slot="inline-link"]').exists()).toBe(true);
        expect(wrapper.find('[aria-hidden="true"] img').exists()).toBe(true);
        expect(wrapper.get('a').text()).toBe('Official documentation');
        expect(wrapper.get('a strong').text()).toBe('Official');
        expect(wrapper.get('a').attributes('rel')).toContain('noopener');
    });

    it('user given a local anchor when reading then retains the original destination', () => {
        const wrapper = link('#section');

        expect(wrapper.get('a').attributes('href')).toBe('#section');
        expect(wrapper.find('[data-slot="inline-link"]').exists()).toBe(false);
    });

    it('user given an unsafe link when reading then cannot follow its script', () => {
        const wrapper = link('javascript:alert(1)');

        expect(wrapper.get('a').attributes('href')).toBeUndefined();
        expect(wrapper.find('[data-slot="inline-link"]').exists()).toBe(false);
    });
});
