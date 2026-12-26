// Copyright (c) 2026. 千诚. Licensed under GPL v3

import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

import { chromium } from '@playwright/test';

const WORLD = 'touchai-bookmark-fixture';
const FIXTURE = 'https://bookmark-fixture.invalid';
const DOCUMENT = `<!doctype html>
<article data-bookmark-key="A">
    <button id="save" aria-pressed="false">Bookmark</button>
    <button id="cancel">Cancel</button>
</article>
<header class="bookmark-menu__title"></header>
<section id="receipts"></section>`;

// Synthetic receipt fields are part of this offline fixture's contract.
function observeBookmarks() {
    const receipts = document.querySelector('#receipts');
    const seen = new WeakSet(receipts.children);
    let pending = null;

    function observeReceipts(records) {
        for (const record of records) {
            for (const entry of record.addedNodes) {
                if (!(entry instanceof HTMLElement) || seen.has(entry)) continue;
                seen.add(entry);
                if (
                    pending &&
                    pending.url === location.href &&
                    pending.card.isConnected &&
                    pending.card.dataset.bookmarkKey === pending.key &&
                    pending.card.contains(pending.button) &&
                    pending.button.getAttribute('aria-pressed') === 'true' &&
                    entry.matches('output[role="status"]') &&
                    entry.dataset.for === pending.key &&
                    entry.textContent === 'Added' &&
                    entry.checkVisibility({ opacityProperty: true, visibilityProperty: true })
                ) {
                    globalThis.confirmFixtureBookmark(pending.key);
                    pending = null;
                }
            }
        }
    }

    const observer = new MutationObserver(observeReceipts);
    observer.observe(receipts, { childList: true });
    navigation.addEventListener('navigate', () => {
        pending = null;
    });
    document.addEventListener(
        'click',
        (event) => {
            if (!event.isTrusted || !(event.target instanceof Element)) return;
            const button = event.target.closest('button');
            const card = button?.closest('[data-bookmark-key]');
            if (!card) return;
            observeReceipts(observer.takeRecords());
            if (button.id === 'cancel' && pending?.card === card) pending = null;
            if (button.id !== 'save' || button.getAttribute('aria-pressed') !== 'false') return;
            pending = { url: location.href, card, button, key: card.dataset.bookmarkKey };
        },
        { capture: true, passive: true }
    );
}

async function mountBookmarkPage(page, cdp, url) {
    await page.goto(url);
    await page.evaluate(() => {
        document.addEventListener('click', (event) => {
            if (event.target.id === 'save') {
                const pressed = event.target.getAttribute('aria-pressed') === 'true';
                event.target.setAttribute('aria-pressed', String(!pressed));
                document.querySelector('.bookmark-menu__title').textContent = 'Added';
            }
        });
    });
    const { frameTree } = await cdp.send('Page.getFrameTree');
    const { executionContextId: contextId } = await cdp.send('Page.createIsolatedWorld', {
        frameId: frameTree.frame.id,
        worldName: WORLD,
    });
    const { exceptionDetails } = await cdp.send('Runtime.evaluate', {
        contextId,
        expression: `(${observeBookmarks})()`,
    });
    assert.equal(exceptionDetails, undefined);
}

async function showReceipt(page, { key, hidden = false } = {}) {
    await page.evaluate(
        ({ key, hidden }) => {
            const output = document.createElement('output');
            output.setAttribute('role', 'status');
            if (key) output.dataset.for = key;
            output.textContent = 'Added';
            output.hidden = hidden;
            document.querySelector('#receipts').append(output);
        },
        { key, hidden }
    );
}

for (const channel of ['chrome', 'msedge']) {
    describe(`native bookmark confirmation on ${channel}`, () => {
        let browser;
        let context;
        let page;
        let cdp;
        let unexpectedRequests;
        let confirmations;

        before(async () => {
            browser = await chromium.launch({ channel, headless: true });
            console.log(`${channel} ${browser.version()}`);
        });
        after(() => browser?.close());

        beforeEach(async () => {
            unexpectedRequests = [];
            confirmations = [];
            context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
            await context.route('**/*', async (route) => {
                const request = route.request();
                if (
                    request.isNavigationRequest() &&
                    [`${FIXTURE}/first`, `${FIXTURE}/second`].includes(request.url())
                ) {
                    await route.fulfill({ contentType: 'text/html', body: DOCUMENT });
                    return;
                }
                unexpectedRequests.push(request.url());
                await route.abort();
            });
            page = await context.newPage();
            page.setDefaultTimeout(5000);
            cdp = await context.newCDPSession(page);
            await cdp.send('Runtime.enable');
            cdp.on('Runtime.bindingCalled', ({ name, payload }) => {
                if (name === 'confirmFixtureBookmark') confirmations.push(payload);
            });
            await cdp.send('Runtime.addBinding', {
                name: 'confirmFixtureBookmark',
                executionContextName: WORLD,
            });
            await mountBookmarkPage(page, cdp, `${FIXTURE}/first`);
        });

        afterEach(async () => {
            await context?.close();
            assert.deepEqual(unexpectedRequests, []);
        });

        async function expectConfirmations(expected) {
            // Flush the CDP events already produced by the page action before reading the log.
            await cdp.send('Runtime.evaluate', { expression: 'location.href' });
            assert.deepEqual(confirmations, expected);
        }

        it('user clicks Bookmark and gets one confirmation after a matching visible receipt', async () => {
            const button = page.getByRole('button', { name: 'Bookmark' });
            await button.click();
            assert.equal(await button.getAttribute('aria-pressed'), 'true');
            assert.equal(await page.locator('.bookmark-menu__title').textContent(), 'Added');
            await expectConfirmations([]);

            await showReceipt(page, { key: 'A' });
            await expectConfirmations(['A']);
            await showReceipt(page, { key: 'A' });
            await expectConfirmations(['A']);
        });

        it('user presses Enter on Bookmark and gets one confirmation after the matching receipt', async () => {
            await page.getByRole('button', { name: 'Bookmark' }).press('Enter');
            await showReceipt(page, { key: 'A' });
            await expectConfirmations(['A']);
        });

        it('user sees the Bookmark control toggle but gets no confirmation without a receipt', async () => {
            await page.getByRole('button', { name: 'Bookmark' }).click();
            await page.locator('.bookmark-menu__title').evaluate((title) => title.remove());
            assert.equal(await page.locator('#save').getAttribute('aria-pressed'), 'true');
            await expectConfirmations([]);
        });

        it('user sees a global toast, hidden receipt or another object’s receipt and still waits', async () => {
            await page.getByRole('button', { name: 'Bookmark' }).click();
            await showReceipt(page);
            await showReceipt(page, { key: 'A', hidden: true });
            await showReceipt(page, { key: 'B' });
            await expectConfirmations([]);
            await showReceipt(page, { key: 'A' });
            await expectConfirmations(['A']);
        });

        it('user clicks Bookmark while an old receipt is displayed and gets no confirmation from it', async () => {
            await showReceipt(page, { key: 'A' });
            await page.getByRole('button', { name: 'Bookmark' }).click();
            await page.locator('#receipts output').evaluate((old) => old.parentNode.append(old));
            await expectConfirmations([]);
        });

        it('user cancels before confirmation and a late receipt does not save the object', async () => {
            await page.getByRole('button', { name: 'Bookmark' }).click();
            await page.getByRole('button', { name: 'Cancel' }).click();
            await showReceipt(page, { key: 'A' });
            await expectConfirmations([]);
        });

        it('user gets no confirmation when the page replaces the bookmarked card before the receipt', async () => {
            await page.getByRole('button', { name: 'Bookmark' }).click();
            await page
                .locator('article')
                .evaluate((card) => card.replaceWith(card.cloneNode(true)));
            await showReceipt(page, { key: 'A' });
            await expectConfirmations([]);
        });

        it('user gets no confirmation when the page reuses the card for a different object', async () => {
            await page.getByRole('button', { name: 'Bookmark' }).click();
            await page.locator('article').evaluate((card) => (card.dataset.bookmarkKey = 'B'));
            await showReceipt(page, { key: 'A' });
            await expectConfirmations([]);
        });

        it('user navigates before the reply and gets no confirmation from the new document', async () => {
            await page.getByRole('button', { name: 'Bookmark' }).click();
            await mountBookmarkPage(page, cdp, `${FIXTURE}/second`);
            await page
                .locator('#save')
                .evaluate((button) => button.setAttribute('aria-pressed', 'true'));
            await showReceipt(page, { key: 'A' });
            await expectConfirmations([]);
        });

        it('user changes the page route before the reply and gets no confirmation from the former route', async () => {
            await page.getByRole('button', { name: 'Bookmark' }).click();
            await page.evaluate(() => history.pushState(null, '', '#next-object'));
            assert.equal(page.url(), `${FIXTURE}/first#next-object`);
            await showReceipt(page, { key: 'A' });
            await expectConfirmations([]);
        });

        it('user leaves and returns by an in-page route and gets no confirmation from the old visit', async () => {
            await page.getByRole('button', { name: 'Bookmark' }).click();
            await page.evaluate(() => history.pushState(null, '', '#next-object'));
            assert.equal(page.url(), `${FIXTURE}/first#next-object`);
            await page.evaluate(() => history.pushState(null, '', '/first'));
            assert.equal(page.url(), `${FIXTURE}/first`);
            await showReceipt(page, { key: 'A' });
            await expectConfirmations([]);
        });

        it('user gets no confirmation when page code clicks Bookmark on its own', async () => {
            await page.locator('#save').evaluate((button) => button.click());
            assert.equal(await page.locator('#save').getAttribute('aria-pressed'), 'true');
            await showReceipt(page, { key: 'A' });
            await expectConfirmations([]);
        });
    });
}
