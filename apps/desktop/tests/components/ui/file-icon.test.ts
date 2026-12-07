import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

import AttachmentCard from '@/components/ui/attachment/AttachmentCard.vue';
import { FileIcon } from '@/components/ui/file-icon';

enableAutoUnmount(afterEach);

describe('user identifies files by their suffix', () => {
    it('user given different source languages when viewing files then sees a distinct symbol for each language', () => {
        const shapes = ['app.ts', 'app.js', 'main.py', 'index.vue', 'lib.rs'].map((name) => {
            const icon = mount(FileIcon, { props: { name } });
            return icon.element.innerHTML;
        });

        expect(new Set(shapes).size).toBe(shapes.length);
    });

    it('user given a known configuration filename when viewing it then sees its tool icon instead of a generic JSON icon', () => {
        const packageFile = mount(FileIcon, { props: { name: 'C:\\project\\package.json' } });
        const jsonFile = mount(FileIcon, { props: { name: 'settings.json' } });

        expect(packageFile.attributes('data-file-type')).toBe('npm');
        expect(packageFile.element.innerHTML).not.toBe(jsonFile.element.innerHTML);
    });

    it.each(['constructor', 'file.constructor', 'file.__proto__', 'toString'])(
        'user given an unknown filename %s when viewing it then sees the fallback file symbol',
        (name) => {
            const icon = mount(FileIcon, { props: { name } });
            const unknown = mount(FileIcon, { props: { name: 'file.unknown' } });

            expect(icon.attributes('data-file-type')).toBe('document');
            expect(icon.element.innerHTML).toBe(unknown.element.innerHTML);
        }
    );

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
