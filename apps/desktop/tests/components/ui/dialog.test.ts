// Copyright (c) 2026. 千诚. Licensed under GPL v3.

/** Dialogs own their shared surface and retain Reka presence and portal behavior. */
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@components/ui/dialog';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

/*
 * Dialog portals into document.body and does not unmount its content between
 * tests, so a stale card from an earlier case would otherwise be the first
 * `[role="dialog"]` a later case finds.
 */
afterEach(() => {
    document.body.innerHTML = '';
});

function mountDialog(contentClass = '', overlayClass = '') {
    return mount(
        {
            components: {
                Dialog,
                DialogContent,
                DialogHeader,
                DialogTitle,
                DialogDescription,
                DialogFooter,
            },
            data: () => ({ contentClass, overlayClass }),
            template: `
                <Dialog :open="true">
                    <DialogContent :class="contentClass" :overlay-class="overlayClass" force-mount>
                        <DialogHeader>
                            <DialogTitle>标题</DialogTitle>
                            <DialogDescription>描述</DialogDescription>
                        </DialogHeader>
                        <p>正文</p>
                        <DialogFooter>footer</DialogFooter>
                    </DialogContent>
                </Dialog>
            `,
        },
        { attachTo: document.body }
    );
}

function mountDialogBeforeSettingsRoot() {
    return mount(
        {
            components: {
                Dialog,
                DialogContent,
                DialogHeader,
                DialogTitle,
            },
            template: `
                <div>
                    <Dialog :open="true">
                        <DialogContent force-mount>
                            <DialogHeader>
                                <DialogTitle>标题</DialogTitle>
                            </DialogHeader>
                        </DialogContent>
                    </Dialog>
                    <div id="settings-modal-root" class="relative"></div>
                </div>
            `,
        },
        { attachTo: document.body }
    );
}

function dialogCard(): Element {
    const card = document.querySelector('[role="dialog"]');
    expect(card, 'dialog content was not rendered').not.toBeNull();
    return card as Element;
}

function cardClasses(): string[] {
    return Array.from(dialogCard().classList);
}

describe('ui/Dialog presence hooks', () => {
    it('user gets a settings-scoped overlay after the shell mounts', async () => {
        const wrapper = mountDialogBeforeSettingsRoot();
        await flushPromises();

        const root = document.getElementById('settings-modal-root');
        expect(root).not.toBeNull();
        expect(root?.contains(dialogCard())).toBe(true);
        expect(cardClasses()).toContain('absolute');
        expect(cardClasses()).not.toContain('fixed');

        wrapper.unmount();
    });

    it('renders the card with the t-modal hook', async () => {
        mountDialog();
        await flushPromises();

        expect(cardClasses()).toContain('t-modal');
    });

    it('renders the overlay with the t-overlay hook', async () => {
        mountDialog();
        await flushPromises();

        // The overlay is the sibling that Reka renders before the card; it carries
        // the same fixed/z-50 positioning as the card, so find it by exclusion.
        const overlays = Array.from(document.querySelectorAll('div')).filter((element) =>
            element.classList.contains('t-overlay')
        );

        expect(overlays.length, 'no element carries t-overlay').toBeGreaterThan(0);
    });

    it('does not rely on animate-in, which Reka cannot detect for exit', async () => {
        mountDialog();
        await flushPromises();

        expect(cardClasses().join(' ')).not.toContain('animate-in');
    });

    it('user sees the shared floating surface when opening a dialog', async () => {
        mountDialog();
        await flushPromises();

        const classes = cardClasses();

        // Positioning is the primitive's job.
        expect(classes).toContain('fixed');
        expect(classes).toContain('z-modal');
        expect(classes).toContain('grid');

        for (const expected of [
            'hairline',
            'rounded-panel',
            'bg-popover',
            'p-6',
            'shadow-popover',
        ]) {
            expect(classes).toContain(expected);
        }
    });

    it('passes a call-site surface through', async () => {
        mountDialog('rounded-xl border border-gray-200 bg-white p-6 shadow-xl');
        await flushPromises();

        const classes = cardClasses();
        for (const expected of ['rounded-xl', 'bg-white', 'p-6', 'shadow-xl']) {
            expect(classes, `call-site class ${expected} was dropped`).toContain(expected);
        }
    });

    it('lets the call site override the overlay class', async () => {
        mountDialog('', 'bg-black/60');
        await flushPromises();

        const overlays = Array.from(document.querySelectorAll('div')).filter((element) =>
            element.classList.contains('t-overlay')
        );

        expect(overlays.some((element) => element.classList.contains('bg-black/60'))).toBe(true);
    });

    it('renders header, body and footer content', async () => {
        mountDialog();
        await flushPromises();

        const text = dialogCard().textContent ?? '';
        expect(text).toContain('标题');
        expect(text).toContain('描述');
        expect(text).toContain('正文');
        expect(text).toContain('footer');
    });
});

describe('ui/Dialog layout primitives', () => {
    it('DialogHeader stacks its children vertically', async () => {
        mountDialog();
        await flushPromises();

        const header = dialogCard().querySelector('.flex-col');
        expect(header, 'header did not render flex-col').not.toBeNull();
        expect(Array.from(header?.classList ?? [])).toContain('gap-1.5');
    });

    it('DialogFooter lays its children out in a row', async () => {
        mountDialog();
        await flushPromises();

        const footer = Array.from(dialogCard().querySelectorAll('div')).find((element) =>
            element.classList.contains('gap-3')
        );

        expect(footer, 'footer did not render gap-3').not.toBeNull();
        expect(Array.from(footer?.classList ?? [])).toContain('flex');
    });

    it('DialogTitle keeps the serif display face', async () => {
        mountDialog();
        await flushPromises();

        const title = dialogCard().querySelector('h2');
        expect(title, 'title did not render as h2').not.toBeNull();

        const classes = Array.from(title?.classList ?? []);
        expect(classes).toContain('font-serif');
        expect(classes).toContain('font-semibold');
    });

    it('DialogDescription uses the muted body colour', async () => {
        mountDialog();
        await flushPromises();

        const description = dialogCard().querySelector('p');
        expect(description, 'description did not render as p').not.toBeNull();

        const classes = Array.from(description?.classList ?? []);
        expect(classes).toContain('text-sm');
        expect(classes).toContain('text-text-secondary');
    });

    it('layout primitives accept a call-site class', async () => {
        const wrapper = mount(DialogFooter, {
            props: { class: 'justify-end' },
            slots: { default: 'footer' },
        });

        expect(wrapper.classes()).toContain('justify-end');
    });
});
