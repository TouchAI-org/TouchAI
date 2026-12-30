import assert from 'node:assert/strict';
import { mkdir, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { getAgentFixture } from '../support/agent-fixture.js';
import { openDataManagementSection } from '../support/data-management.js';
import {
    switchToWindowContaining,
    useInterfaceLanguage,
    waitForE2eBridge,
    waitForTestIdDisplayed,
} from '../support/desktop.js';
import {
    assertIntegrity,
    createIntegrityProject,
    dismissFinishedOperation,
    finishCleanup,
    inspectArchive,
    inspectDatabase,
    invokeStorage,
    openCleanup,
    openIntegritySettings,
} from '../support/storage-integrity.js';

const leaves = {
    preferences: 'App preferences',
    models: 'Model services',
    tools: 'Built-in tools',
    mcp: 'MCP servers',
    browser: 'Browser',
    webSearch: 'Web search',
    computerUse: 'Computer control',
    conversations: 'Conversations',
    searchHistory: 'Search history',
    knowledge: 'Knowledge base',
};

async function click(testId) {
    const element = await waitForTestIdDisplayed(testId);
    await element.scrollIntoView();
    await element.click();
}

async function changeLanguage(locale) {
    await waitForE2eBridge();
    await useInterfaceLanguage(locale);
    await switchToWindowContaining('/settings');
}

async function expectLayout() {
    const layout = await browser.execute(() => {
        const dialog = document.querySelector('[role="dialog"][data-state="open"]');
        const bounds = dialog?.getBoundingClientRect();
        const footer = dialog
            ?.querySelector('[data-testid="storage-cleanup-cancel"]')
            ?.getBoundingClientRect();
        return {
            overflow: document.documentElement.scrollWidth > innerWidth,
            dialogOverflow: dialog ? dialog.scrollWidth > dialog.clientWidth + 1 : false,
            inside:
                !bounds ||
                (bounds.left >= 0 &&
                    bounds.top >= 0 &&
                    bounds.right <= innerWidth + 1 &&
                    bounds.bottom <= innerHeight + 1),
            footerVisible: !footer || (footer.top >= 0 && footer.bottom <= innerHeight),
        };
    });
    assert.deepEqual(layout, {
        overflow: false,
        dialogOverflow: false,
        inside: true,
        footerVisible: true,
    });
}

describe('user given every storage type reviews complete data settings', () => {
    let database;
    let project;
    const evidence = [];

    before(async () => {
        database = inspectDatabase(getAgentFixture().appRoot);
        await openIntegritySettings();
        project = await createIntegrityProject(database);
        const files = [
            'cache/originals/review-original.txt',
            'cache/icons/review-thumbnail.png',
            'cache/temporary/review-temporary.txt',
            'cache/temporary/browser-screenshot-review.png',
            'cache/computer-use-trajectories/cua-driver/review-task/actions.json',
            'cache/computer-use-trajectories/agent-desktop/review-task/actions.json',
            'cache/computer-use-trajectories/other/review-task/actions.json',
            'assets/bin/computer-use-drivers/cua-driver/review/driver.bin',
            'assets/bin/computer-use-drivers/agent-desktop/review/driver.bin',
            'computer-use/review-legacy-driver.bin',
            'assets/bin/review-tool.bin',
            'assets/review-resource.json',
            'data/browser-data/Default/Network/Cookies',
            'data/browser-data/Default/History',
        ];
        const now = Date.now();
        for (const filename of files) {
            const target = path.join(database.appRoot, filename);
            await mkdir(path.dirname(target), { recursive: true });
            await writeFile(target, Buffer.alloc(8192, 17));
            const date = new Date(now - 45 * 86400_000);
            await utimes(target, date, date);
        }
        const logDirectory = path.join(database.appRoot, 'logs/review-large-list');
        await mkdir(logDirectory, { recursive: true });
        for (let batch = 0; batch < 1000; batch += 50) {
            await Promise.all(
                Array.from({ length: 50 }, async (_, offset) => {
                    const index = batch + offset;
                    const target = path.join(
                        logDirectory,
                        `review-${String(index).padStart(4, '0')}.log`
                    );
                    await writeFile(target, Buffer.alloc(index === 0 ? 0 : 256, index % 255));
                    const date = new Date(now - [1, 10, 45, 120][index % 4] * 86400_000);
                    await utimes(target, date, date);
                })
            );
        }
    });

    beforeEach(async () => {
        await dismissFinishedOperation();
        await changeLanguage('en-US');
        await browser.setWindowSize(1168, 748);
        await openDataManagementSection();
    });

    afterEach(async function () {
        await assertIntegrity(database);
        evidence.push({
            scenario: this.currentTest.title,
            state: this.currentTest.state,
            durationMs: this.currentTest.duration,
        });
        if (this.currentTest.state === 'failed')
            await browser.saveScreenshot(
                path.join(database.appRoot, `interaction-failure-${Date.now()}.png`)
            );
        await writeFile(
            path.join(database.appRoot, 'interaction-results.json'),
            JSON.stringify(evidence, null, 2)
        );
    });

    after(async () => {
        await project?.dispose();
        await getAgentFixture().assertHealthy();
    });

    it('user when reviewing both languages and window sizes then sees a usable chart and all cleanup groups without overflow', async () => {
        for (const locale of ['en-US', 'zh-CN']) {
            await changeLanguage(locale);
            for (const [width, height] of [
                [1168, 748],
                [968, 608],
            ]) {
                await browser.setWindowSize(width, height);
                await click('settings-storage-refresh');
                await (await waitForTestIdDisplayed('settings-storage-cleanup')).waitForEnabled();
                assert.equal(
                    await $('[data-testid="settings-storage-total"] svg').isExisting(),
                    true
                );
                await expectLayout();
                await openCleanup();
                assert.equal(await $$('[role="dialog"] h3').length, 5);
                assert.equal(
                    await $('[data-testid="storage-database-settings"]').isExisting(),
                    false
                );
                assert.equal(
                    await $('[data-testid="storage-asset-system_skills"]').isExisting(),
                    false
                );
                await click('storage-choice-unused');
                assert.equal(
                    await $('[data-testid="storage-choice-clipboard"]').isExisting(),
                    true
                );
                await expectLayout();
                await click('storage-choice-all');
                await expectLayout();
                await finishCleanup(false);
                await project.assertFiles();
            }
        }
    });

    it('user when filtering a large log list then keeps exclusions and bounded rows while an empty range blocks cleanup', async () => {
        const snapshot = project.snapshot();
        await openCleanup();
        await click('storage-row-diagnostic_logs-expand');
        await click('storage-log-activity');
        const panel = await waitForTestIdDisplayed('storage-items-activity');
        await browser.waitUntil(async () => (await panel.getAttribute('aria-busy')) === 'false');
        assert.ok((await panel.$$('[role="checkbox"]')).length <= 40);
        await click('storage-range-activity-trigger');
        for (const [width, height] of [
            [968, 608],
            [1168, 748],
        ]) {
            await browser.setWindowSize(width, height);
            await browser.waitUntil(() =>
                browser.execute(() => {
                    const content = document
                        .querySelector('[data-testid="storage-range-activity-content"]')
                        ?.getBoundingClientRect();
                    const trigger = document
                        .querySelector('[data-testid="storage-range-activity-trigger"]')
                        ?.getBoundingClientRect();
                    const buttons = [
                        ...document.querySelectorAll(
                            '[data-testid="storage-range-activity-content"] [data-preset]'
                        ),
                    ].map((button) => button.getBoundingClientRect());
                    return (
                        content &&
                        trigger &&
                        content.left >= 0 &&
                        content.top >= trigger.bottom &&
                        content.right <= innerWidth + 1 &&
                        content.bottom <= innerHeight + 1 &&
                        content.width <= 288.5 &&
                        content.height <= 285 &&
                        buttons.every((button) => Math.abs(button.top - buttons[0].top) <= 1)
                    );
                })
            );
        }
        for (const value of ['all', '7', '30', '90'])
            assert.equal(
                await $(`[data-testid="storage-range-activity-${value}"]`).isExisting(),
                true
            );
        await click('storage-range-activity-30');
        await browser.waitUntil(async () => (await panel.getAttribute('aria-busy')) === 'false');
        const search = await panel.$('[data-testid="storage-items-search"]');
        await search.waitForEnabled();
        await search.setValue('review-0002');
        const file = await panel.$('[role="checkbox"][aria-label="review-0002.log"]');
        await file.waitForDisplayed();
        await file.waitForEnabled();
        assert.equal(await file.getAttribute('aria-checked'), 'true');
        await file.click();
        await browser.waitUntil(async () => (await file.getAttribute('aria-checked')) === 'false', {
            timeoutMsg: 'The matching log file did not become excluded after clicking it.',
        });
        await search.clearValue();
        await search.setValue('review-0002');
        await file.waitForDisplayed();
        await file.waitForEnabled();
        assert.equal(await file.getAttribute('aria-checked'), 'false');
        await search.clearValue();
        await click('storage-range-activity-trigger');
        const rangeBeforeDraft = await $(
            '[data-testid="storage-range-activity-trigger"]'
        ).getText();
        const content = await waitForTestIdDisplayed('storage-range-activity-content');
        await click('storage-range-activity-next-month');
        const days = await content.$$(
            '[data-reka-calendar-cell-trigger]:not([data-outside-view]):not([data-disabled])'
        );
        await days[0].click();
        assert.equal(
            await $('[data-testid="storage-range-activity-trigger"]').getText(),
            rangeBeforeDraft
        );
        await days[6].click();
        await content.waitForExist({ reverse: true });
        await browser.waitUntil(async () =>
            (await panel.getText()).includes('No items in this range')
        );
        assert.notEqual(
            await $('[data-testid="storage-range-activity-trigger"]').getText(),
            rangeBeforeDraft
        );
        assert.equal(
            await (await waitForTestIdDisplayed('storage-cleanup-confirm')).isEnabled(),
            false
        );
        await click('storage-range-activity-trigger');
        await click('storage-range-activity-all');
        await (await waitForTestIdDisplayed('storage-cleanup-confirm')).waitForEnabled();
        const viewport = await panel.$('[data-testid="storage-items-viewport"]');
        await browser.execute((element) => {
            element.scrollTop = element.scrollHeight - element.clientHeight;
        }, viewport);
        await browser.waitUntil(async () => (await panel.getAttribute('aria-busy')) === 'false');
        assert.ok((await panel.$$('[role="checkbox"]')).length <= 40);
        await finishCleanup(false);
        assert.deepEqual(project.snapshot(), snapshot);
        await project.assertFiles();
    });

    it('user when changing retention and diagnostic mode then persists the choice and can return to the original settings', async () => {
        const retention = database.query(
            "SELECT value FROM settings WHERE key='usage_detail_retention_days'"
        )[0]?.value;
        await click('settings-data-retention-trigger');
        await click('settings-data-retention-option-90');
        await browser.waitUntil(
            () =>
                Number(
                    database.query(
                        "SELECT value FROM settings WHERE key='usage_detail_retention_days'"
                    )[0]?.value
                ) === 90
        );
        await openDataManagementSection();
        assert.match(
            await (await waitForTestIdDisplayed('settings-data-retention-trigger')).getText(),
            /90/
        );
        await click('settings-data-retention-trigger');
        await click(`settings-data-retention-option-${Number(retention ?? 0)}`);
        const diagnostic = await $(
            '[data-settings-search-target="diagnostic-mode"] [role="switch"]'
        );
        await diagnostic.scrollIntoView();
        const original = await diagnostic.getAttribute('aria-checked');
        await diagnostic.click();
        await browser.waitUntil(
            async () => (await diagnostic.getAttribute('aria-checked')) !== original
        );
        await diagnostic.click();
        await browser.waitUntil(
            async () => (await diagnostic.getAttribute('aria-checked')) === original
        );
        await click('settings-diagnostics-export');
        const confirmation = await $('[role="alertdialog"]');
        await confirmation.waitForDisplayed();
        const buttons = await confirmation.$$('button');
        await buttons[buttons.length - 2].click();
        await confirmation.waitForExist({ reverse: true });
        await $('[data-testid="settings-analytics-share"]').scrollIntoView();
        assert.equal(
            await $('[data-settings-search-target="analytics"] button[aria-expanded]').isExisting(),
            false
        );
    });

    it('user when choosing a data folder and cancelling then keeps the active location without reopening confirmation', async () => {
        const location = await invokeStorage('storage_get_location');
        const candidate = path.join(path.dirname(database.appRoot), 'review-picker-destination');
        await browser.execute((destination) => {
            window.__storageIntegrityDialogs.openPath = destination;
        }, candidate);
        await click('settings-data-location-pick');
        const input = await waitForTestIdDisplayed('settings-data-location-input');
        assert.equal(await input.getValue(), candidate);
        await input.click();
        await browser.keys('Enter');
        const dialog = await $('[role="alertdialog"]');
        await dialog.waitForDisplayed();
        const buttons = await dialog.$$('button');
        const cancel = buttons[buttons.length - 2];
        const action = buttons[buttons.length - 1];
        for (const [index, button] of [cancel, action, cancel].entries()) {
            await browser.waitUntil(() =>
                browser.execute((element) => document.activeElement === element, button)
            );
            const focus = await browser.execute((element) => {
                const style = getComputedStyle(element);
                return {
                    outline: style.outlineStyle,
                    borderWidth: parseFloat(style.borderTopWidth),
                };
            }, button);
            assert.equal(focus.outline, 'none');
            assert.ok(focus.borderWidth <= 1);
            if (index === 0) {
                await browser.keys('Tab');
            } else if (index === 1) {
                await browser.keys(['Shift', 'Tab']);
            }
        }
        await cancel.click();
        await dialog.waitForExist({ reverse: true });
        await click('settings-data-retention-trigger');
        await browser.keys('Escape');
        assert.equal(await $('[role="alertdialog"]').isExisting(), false);
        assert.deepEqual(await invokeStorage('storage_get_location'), location);
    });

    for (const [key, label] of Object.entries(leaves)) {
        it(`user when exporting only ${label} then receives that exact scope and preserves local data`, async () => {
            const snapshot = project.snapshot();
            const filename = path.join(project.directory, `${key}.zip`);
            await browser.execute((destination) => {
                window.__storageIntegrityDialogs.savePath = destination;
            }, filename);
            const row = await $('[data-settings-search-target="export-settings"]');
            await row.scrollIntoView();
            await (await row.$('button')).click();
            const dialog = await $('[role="dialog"][data-state="open"]');
            await dialog.waitForDisplayed();
            for (const group of ['Settings', 'Tools', 'Data'])
                await (await dialog.$(`[role="checkbox"][aria-label="${group}"]`)).click();
            const buttons = await dialog.$$('button');
            const confirm = buttons[buttons.length - 1];
            assert.equal(await confirm.isEnabled(), false);
            const leaf = await dialog.$(`[role="checkbox"][aria-label="${label}"]`);
            await leaf.scrollIntoView();
            await leaf.click();
            await expectLayout();
            await confirm.waitForEnabled();
            await confirm.click();
            await dismissFinishedOperation(true);
            const archive = await inspectArchive(filename, project.directory);
            assert.deepEqual(archive.manifest.scope, {
                selected: Object.fromEntries(
                    Object.keys(leaves).map((candidate) => [candidate, candidate === key])
                ),
            });
            if (key !== 'conversations') {
                assert.equal(archive.sessions.length, 0);
                assert.equal(archive.attachments.length, 0);
            }
            assert.deepEqual(project.snapshot(), snapshot);
            await project.assertFiles();
        });
    }
});
