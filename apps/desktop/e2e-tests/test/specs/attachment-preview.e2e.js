import assert from 'node:assert/strict';

import {
    callE2eBridge,
    resetSearchSurface,
    useInterfaceLanguage,
    waitForE2eBridge,
    waitForTestIdDisplayed,
} from '../support/desktop.js';
import { APPROVAL_REQUEST } from '../support/fixtures.js';

const preview = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#d7c9b9"/></svg>').toString('base64')}`;
const message = {
    id: 'preview-message',
    role: 'user',
    content: 'Review these images.',
    parts: [],
    timestamp: 1,
    attachments: ['First.png', 'Second.png'].map((name) => ({
        id: name,
        type: 'image',
        name,
        path: name,
        originPath: name,
        preview,
    })),
};

describe('given attachment and command interactions in the native search window', () => {
    before(async () => {
        await waitForE2eBridge();
        await useInterfaceLanguage();
    });
    beforeEach(resetSearchSurface);
    afterEach(async () => {
        if (await $('.pswp').isExisting()) {
            await $('.pswp__button--close').click();
            await $('.pswp').waitForExist({ reverse: true });
        }
        await resetSearchSurface();
    });

    it('user given a short conversation when opening an image by keyboard then gets usable native space and Escape restores the conversation', async () => {
        await callE2eBridge('setConversation', [message]);
        await waitForTestIdDisplayed('conversation-panel-host');
        const image = await $('[data-attachment-id="First.png"] button[aria-haspopup="dialog"]');
        await image.waitForDisplayed();
        await browser.execute((trigger) => trigger.focus(), image);
        await browser.keys('Enter');
        await $('.pswp').waitForDisplayed();
        await browser.waitUntil(async () =>
            browser.execute(() => document.activeElement?.classList.contains('pswp'))
        );
        const currentImage = () =>
            $('.pswp__item[aria-hidden="false"] img:not(.pswp__img--placeholder)');
        assert.equal(await currentImage().getAttribute('alt'), 'First.png');
        assert.equal(await $('.pswp__filename').isExisting(), false);
        assert.equal(await $('.pswp__counter').isExisting(), false);
        assert.equal(await $('.pswp__thumbnails').isExisting(), false);
        const geometry = await browser.execute(() => {
            const viewer = document.querySelector('.pswp').getBoundingClientRect();
            const card = document
                .querySelector('[data-testid="search-view-card"]')
                .getBoundingClientRect();
            return {
                height: viewer.height,
                width: viewer.width,
                cardHeight: card.height,
                cardWidth: card.width,
            };
        });
        assert.ok(geometry.height >= 419, JSON.stringify(geometry));
        assert.ok(Math.abs(geometry.height - geometry.cardHeight) <= 1, JSON.stringify(geometry));
        assert.ok(Math.abs(geometry.width - geometry.cardWidth) <= 1, JSON.stringify(geometry));
        await browser.keys('ArrowRight');
        await browser.waitUntil(
            async () => (await currentImage().getAttribute('alt')) === 'Second.png'
        );
        await browser.keys('Escape');
        await $('.pswp').waitForExist({ reverse: true });
        const focus = await browser.execute(
            (trigger) => ({
                restored: document.activeElement === trigger,
                connected: trigger.isConnected,
                activeTag: document.activeElement?.tagName,
                activeRole: document.activeElement?.getAttribute('role'),
                activeAttachment: document.activeElement
                    ?.closest('[data-attachment-id]')
                    ?.getAttribute('data-attachment-id'),
                editorFocused: Boolean(document.activeElement?.closest('.ProseMirror')),
            }),
            image
        );
        assert.ok(focus.restored, JSON.stringify(focus));
        assert.equal(await $('[data-testid="search-bar"]').isDisplayed(), true);
    });

    it('user given command approval when tabbing to Allow and pressing Enter then resolves only that request', async () => {
        await callE2eBridge('setAskUserRequest', APPROVAL_REQUEST);
        const panel = await waitForTestIdDisplayed('ask-user-panel');
        const cancel = await panel.$('[data-action="reject"]');
        const allow = await panel.$('[data-action="approve"]');
        await allow.waitForEnabled();
        await browser.execute(() => document.querySelector('[data-action="reject"]').focus());
        await browser.keys('Tab');
        assert.equal(await allow.isFocused(), true);
        const [cancelBox, allowBox] = await browser.execute(() =>
            ['reject', 'approve'].map((action) => {
                const rect = document
                    .querySelector(`[data-action="${action}"]`)
                    .getBoundingClientRect();
                return { left: rect.left, top: rect.top };
            })
        );
        assert.ok(allowBox.left > cancelBox.left);
        assert.ok(Math.abs(allowBox.top - cancelBox.top) <= 1);
        assert.equal(await cancel.isDisplayed(), true);
        await browser.keys('Enter');
        await panel.waitForExist({ reverse: true });
    });
});
