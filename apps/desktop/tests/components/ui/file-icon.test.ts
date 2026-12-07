import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

import AttachmentCard from '@/components/ui/attachment/AttachmentCard.vue';
import { FileIcon } from '@/components/ui/file-icon';

enableAutoUnmount(afterEach);

describe('user identifies files by their suffix', () => {
    it.each([
        ['C:\\Reports\\中文简历.PDF', 'pdf'],
        ['/reports/letter.docx', 'word'],
        ['budget.XLSX', 'table'],
        ['slides.pptx', 'powerpoint'],
        ['settings.json', 'json'],
        ['readme.md', 'markdown'],
        ['archive.tar.gz', 'zip'],
        ['photo.png', 'image'],
        ['unknown.custom', 'document'],
        ['README', 'document'],
    ])('user given %s when viewing an attachment then sees the fixed %s icon', (name, type) => {
        const wrapper = mount(AttachmentCard, { props: { name } });

        const icon = wrapper.get('[data-slot="file-icon"]');
        expect(icon.attributes('data-file-type')).toBe(type);
        expect(icon.element.tagName.toLowerCase()).toBe('svg');
        expect(icon.attributes('aria-hidden')).toBe('true');
        expect(wrapper.get('[data-attachment-name]').text()).toBe(name);
        expect(wrapper.find('img').exists()).toBe(false);
    });

    it('user given a directory with a dot in its name when viewing then sees a folder icon', () => {
        const wrapper = mount(FileIcon, {
            props: { name: 'reports.pdf', mimeType: 'application/x-directory' },
        });

        expect(wrapper.attributes('data-file-type')).toBe('folder');
    });

    it('user given a changed attachment name when rendering again then sees the new file type', async () => {
        const wrapper = mount(FileIcon, { props: { name: 'resume.pdf' } });

        await wrapper.setProps({ name: 'budget.xlsx' });

        expect(wrapper.attributes('data-file-type')).toBe('table');
        expect(wrapper.classes().sort()).toMatchSnapshot();
    });
});
