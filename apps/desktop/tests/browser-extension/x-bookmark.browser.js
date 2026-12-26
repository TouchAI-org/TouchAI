import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

import { chromium } from '@playwright/test';

import { captureX, readXPage } from '../../../browser-extension/src/x.js';

const WORLD = 'touchai-x-bookmark-fixture';
const FIXTURE_URL = 'https://x.com/hiqiancheng/status/42';
const CONTENT_SCRIPT = readFileSync(
    new URL('../../../browser-extension/src/x-bookmark.js', import.meta.url),
    'utf8'
);

function documentHtml() {
    return [
        '<!doctype html><main><ol>',
        '<li id="target-card">',
        '<div><article><a href="/hiqiancheng/status/42">status</a>',
        '<div lang="zh-CN" dir="auto">这是当前 X 帖子的正文。</div></article>',
        '<div role="group"><button id="bookmark" aria-label="书签" aria-pressed="false">书签</button></div></div>',
        '</li>',
        '</ol></main>',
    ].join('');
}

for (const channel of ['chrome', 'msedge']) {
    describe('Given an unbookmarked X status is open in ' + channel, () => {
        let browser;
        let context;
        let page;
        let cdp;
        let executionContextId;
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
                if (request.isNavigationRequest() && request.url() === FIXTURE_URL) {
                    await route.fulfill({
                        contentType: 'text/html; charset=utf-8',
                        body: documentHtml(),
                    });
                    return;
                }
                unexpectedRequests.push(request.url());
                await route.abort();
            });

            page = await context.newPage();
            page.setDefaultTimeout(5000);
            await page.goto(FIXTURE_URL);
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
            ({ executionContextId } = await cdp.send('Page.createIsolatedWorld', {
                frameId: frameTree.frame.id,
                worldName: WORLD,
            }));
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

        async function settle() {
            await page.waitForTimeout(500);
            await cdp.send('Runtime.evaluate', { expression: 'location.href' });
        }

        it('user gets one candidate Given a status is unbookmarked, When the trusted bookmark click is saved, Then one same-status candidate is emitted', async () => {
            await page.locator('#bookmark').click();
            await page.locator('#bookmark').evaluate((button) => {
                button.setAttribute('aria-label', '已加入书签');
                button.setAttribute('aria-pressed', 'true');
            });
            await settle();

            assert.equal(confirmations.length, 1);
            assert.equal(confirmations[0].type, 'touchai-site-bookmark-confirmed');
            assert.equal(confirmations[0].site, 'x.com');
            assert.equal(confirmations[0].objectId, '42');
            assert.equal(confirmations[0].url, FIXTURE_URL);
            assert.match(confirmations[0].candidateId, /^[A-Za-z0-9_-]{1,64}$/u);

            const read = await cdp.send('Runtime.evaluate', {
                contextId: executionContextId,
                expression: '(' + readXPage.toString() + ")('parent')",
                returnByValue: true,
            });
            assert.equal(read.exceptionDetails, undefined);
            assert.equal(read.result.value.statusId, '42');
            assert.equal(read.result.value.body, '这是当前 X 帖子的正文。');
            assert.equal(
                captureX(read.result.value, '', { intent: 'parent' }).object_key,
                'status:42'
            );

            await page.locator('#bookmark').evaluate((button) => {
                button.setAttribute('data-unrelated-update', '1');
            });
            await settle();
            assert.equal(confirmations.length, 1);
        });

        it('user gets no candidate Given a status is already saved, When its bookmark button is clicked, Then no candidate is emitted', async () => {
            await page.locator('#bookmark').evaluate((button) => {
                button.setAttribute('aria-label', '已加入书签');
                button.setAttribute('aria-pressed', 'true');
            });
            await page.locator('#bookmark').click();
            await settle();

            assert.deepEqual(confirmations, []);
        });

        it('user gets no candidate Given a button only changes appearance, When it receives a trusted click, Then no candidate is emitted', async () => {
            await page.locator('#bookmark').click();
            await page
                .locator('#bookmark')
                .evaluate((button) => button.classList.add('bookmarked'));
            await settle();

            assert.deepEqual(confirmations, []);
        });

        it('user gets no candidate Given another control in the same card is saved, When the clicked bookmark stays unsaved, Then no candidate is emitted', async () => {
            await page.locator('#bookmark').click();
            await page.locator('#target-card').evaluate((card) => {
                const unrelatedBookmark = document.createElement('button');
                unrelatedBookmark.setAttribute('aria-label', '已加入书签');
                unrelatedBookmark.setAttribute('aria-pressed', 'true');
                card.append(unrelatedBookmark);
            });
            await settle();

            assert.deepEqual(confirmations, []);
        });

        it('user gets no candidate Given a different status is visible, When its bookmark is clicked, Then no candidate is emitted for the current status', async () => {
            await page.locator('ol').evaluate((list) => {
                const card = document.createElement('li');
                card.innerHTML =
                    '<div><article><a href="/hiqiancheng/status/41">other</a></article><div role="group"><button id="other-bookmark" aria-label="书签" aria-pressed="false">书签</button></div></div>';
                list.prepend(card);
            });
            const otherButton = page.locator('#other-bookmark');
            await otherButton.click();
            await otherButton.evaluate((button) => {
                button.setAttribute('aria-label', '已加入书签');
                button.setAttribute('aria-pressed', 'true');
            });
            await settle();

            assert.deepEqual(confirmations, []);
        });

        it('user gets no candidate Given page script dispatches a click, When the status appears saved, Then no candidate is emitted', async () => {
            await page.locator('#bookmark').evaluate((button) => button.click());
            await page.locator('#bookmark').evaluate((button) => {
                button.setAttribute('aria-label', '已加入书签');
                button.setAttribute('aria-pressed', 'true');
            });
            await settle();

            assert.deepEqual(confirmations, []);
        });

        it('user gets one candidate Given unrelated labels keep changing, When the status becomes saved, Then one confirmation is emitted', async () => {
            await page.locator('#bookmark').click();
            const interval = await page.evaluate(() => {
                const ambientUpdate = document.createElement('span');
                document.body.append(ambientUpdate);
                let revision = 0;
                return window.setInterval(() => {
                    revision += 1;
                    ambientUpdate.setAttribute('aria-label', `live-update-${revision}`);
                }, 100);
            });

            await page.locator('#bookmark').evaluate((button) => {
                button.setAttribute('aria-label', '已加入书签');
                button.setAttribute('aria-pressed', 'true');
            });
            await page.waitForTimeout(700);

            assert.equal(confirmations.length, 1);
            await page.evaluate((timer) => window.clearInterval(timer), interval);
        });
    });
}
