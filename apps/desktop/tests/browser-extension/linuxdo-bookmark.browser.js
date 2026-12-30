import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

import { chromium } from '@playwright/test';

const WORLD = 'touchai-linuxdo-bookmark-fixture';
const FIXTURE = 'https://linux.do/t/topic/1234';
const CONTENT_SCRIPT = readFileSync(
    new URL('../../../browser-extension/src/linuxdo-bookmark.js', import.meta.url),
    'utf8'
);
const DOCUMENT = [
    '<!doctype html>',
    '<main>',
    '    <article id="post_3">',
    '        <button class="bookmark" aria-label="为此回复添加书签" aria-pressed="false">书签</button>',
    '    </article>',
    '    <article id="post_4">',
    '        <button class="bookmark" aria-label="为此回复添加书签" aria-pressed="false">书签</button>',
    '    </article>',
    '    <div class="bookmark-menu__title"></div>',
    '</main>',
].join('\n');

for (const channel of ['chrome', 'msedge']) {
    describe('LINUX DO favorite confirmation in ' + channel, () => {
        let browser;
        let context;
        let page;
        let cdp;
        let confirmations;
        let unexpectedRequests;

        before(async () => {
            browser = await chromium.launch({ channel, headless: true });
            console.log(channel + ' ' + browser.version());
        });

        after(() => browser?.close());

        beforeEach(async () => {
            confirmations = [];
            unexpectedRequests = [];
            context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
            await context.route('**/*', async (route) => {
                const request = route.request();
                if (request.isNavigationRequest() && request.url() === FIXTURE) {
                    await route.fulfill({ contentType: 'text/html', body: DOCUMENT });
                    return;
                }
                unexpectedRequests.push(request.url());
                await route.abort();
            });

            page = await context.newPage();
            page.setDefaultTimeout(5000);
            await page.goto(FIXTURE);
            cdp = await context.newCDPSession(page);
            await cdp.send('Runtime.enable');
            await cdp.send('Runtime.addBinding', {
                name: 'reportBookmark',
                executionContextName: WORLD,
            });
            cdp.on('Runtime.bindingCalled', ({ name, payload }) => {
                if (name === 'reportBookmark') confirmations.push(JSON.parse(payload));
            });
            const { frameTree } = await cdp.send('Page.getFrameTree');
            const { executionContextId } = await cdp.send('Page.createIsolatedWorld', {
                frameId: frameTree.frame.id,
                worldName: WORLD,
            });
            const setup =
                'globalThis.chrome = { runtime: { sendMessage: message => reportBookmark(JSON.stringify(message)), onMessage: { addListener: () => {} } } };\n' +
                CONTENT_SCRIPT;
            const installed = await cdp.send('Runtime.evaluate', {
                contextId: executionContextId,
                expression: setup,
            });
            assert.equal(installed.exceptionDetails, undefined);
        });

        afterEach(async () => {
            await context?.close();
            assert.deepEqual(unexpectedRequests, [], 'the fixture must stay offline');
        });

        async function expectConfirmations(expectedCount) {
            await cdp.send('Runtime.evaluate', { expression: 'location.href' });
            assert.equal(confirmations.length, expectedCount);
        }

        it('user clicks an unbookmarked reply and gets one confirmation from its changed control', async () => {
            await page.locator('#post_3 .bookmark').click();
            await page.locator('.bookmark-menu__title').evaluate((title) => {
                title.textContent = '书签已保存';
            });
            await expectConfirmations(0);

            await page.locator('#post_3 .bookmark').evaluate((button) => {
                button.classList.add('bookmarked');
                button.setAttribute('aria-pressed', 'true');
                button.setAttribute('aria-label', '您已将此添加为书签。');
            });
            await page.waitForTimeout(50);
            await cdp.send('Runtime.evaluate', { expression: 'location.href' });
            assert.equal(confirmations.length, 1);
            assert.equal(confirmations[0].type, 'touchai-linuxdo-bookmark-confirmed');
            assert.equal(confirmations[0].postNumber, '3');
            assert.equal(confirmations[0].url, FIXTURE);
            assert.match(confirmations[0].candidateId, /^[A-Za-z0-9_-]{1,64}$/u);

            await page.locator('#post_3 .bookmark').evaluate((button) => {
                button.setAttribute('data-unrelated-update', '1');
            });
            await cdp.send('Runtime.evaluate', { expression: 'location.href' });
            assert.equal(confirmations.length, 1);
        });

        it('user sees a pre-existing bookmark and gets no new confirmation', async () => {
            await page.locator('#post_3 .bookmark').evaluate((button) => {
                button.classList.add('bookmarked');
                button.setAttribute('aria-pressed', 'true');
                button.setAttribute('aria-label', '您已将此添加为书签。');
            });
            await page.locator('#post_3 .bookmark').click();
            await expectConfirmations(0);
        });

        it('user sees the control change color without its success state and gets no confirmation', async () => {
            await page.locator('#post_3 .bookmark').click();
            await page.locator('#post_3 .bookmark').evaluate((button) => {
                button.classList.add('bookmarked');
            });
            await expectConfirmations(0);
        });

        it('user clicks a different reply while another action is pending and only the latest reply confirms', async () => {
            await page.locator('#post_3 .bookmark').click();
            await page.locator('#post_4 .bookmark').click();
            await page.locator('#post_3 .bookmark').evaluate((button) => {
                button.classList.add('bookmarked');
                button.setAttribute('aria-label', '您已将此添加为书签。');
            });
            await expectConfirmations(0);

            await page.locator('#post_4 .bookmark').evaluate((button) => {
                button.classList.add('bookmarked');
                button.setAttribute('aria-label', '您已将此添加为书签。');
            });
            await page.waitForTimeout(50);
            await cdp.send('Runtime.evaluate', { expression: 'location.href' });
            assert.equal(confirmations.length, 1);
            assert.equal(confirmations[0].postNumber, '4');
        });

        it('user navigates to another page before the reply succeeds and gets no confirmation', async () => {
            await page.locator('#post_3 .bookmark').click();
            await page.evaluate(() => history.pushState(null, '', '/t/topic/5678'));
            await page.locator('#post_3 .bookmark').evaluate((button) => {
                button.classList.add('bookmarked');
                button.setAttribute('aria-label', '您已将此添加为书签。');
            });
            await expectConfirmations(0);
        });

        it('user sees a page-recycled reply and gets no confirmation from the old target', async () => {
            await page.locator('#post_3 .bookmark').click();
            await page.locator('#post_3').evaluate((post) => {
                post.replaceWith(post.cloneNode(true));
            });
            await page.locator('#post_3 .bookmark').evaluate((button) => {
                button.classList.add('bookmarked');
                button.setAttribute('aria-label', '您已将此添加为书签。');
            });
            await expectConfirmations(0);
        });

        it('user triggers the page with a synthetic click and gets no confirmation', async () => {
            await page.locator('#post_3 .bookmark').evaluate((button) => button.click());
            await page.locator('#post_3 .bookmark').evaluate((button) => {
                button.classList.add('bookmarked');
                button.setAttribute('aria-label', '您已将此添加为书签。');
            });
            await expectConfirmations(0);
        });
    });
}
