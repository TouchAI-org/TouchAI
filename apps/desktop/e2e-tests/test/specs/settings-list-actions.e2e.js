import assert from 'node:assert/strict';

import {
    callE2eBridge,
    closeSettingsWindow,
    switchToWindowContaining,
    switchToWindowWithE2eBridge,
    useInterfaceLanguage,
    useProductFont,
    waitForE2eBridge,
    waitForTestIdDisplayed,
} from '../support/desktop.js';

describe('given the native settings window contains provider and server lists', () => {
    let mainWindow;
    let settingsWindow;

    before(async () => {
        await waitForE2eBridge();
        await useInterfaceLanguage('zh-CN');
        await useProductFont();
        mainWindow = await browser.getWindowHandle();
        await callE2eBridge('openSettingsWindow');
        settingsWindow = await switchToWindowContaining('/settings');
        await waitForTestIdDisplayed('settings-view');
        await useProductFont();
    });

    after(async () => {
        if (!settingsWindow) return;
        await browser.switchToWindow(settingsWindow);
        await closeSettingsWindow();
        await switchToWindowWithE2eBridge(mainWindow);
        await useInterfaceLanguage();
    });

    it('user opens the existing configuration forms when activating the last add row in each list', async () => {
        await (await waitForTestIdDisplayed('settings-nav-ai-services')).click();
        const addProvider = await waitForTestIdDisplayed('settings-add-custom-provider-button');
        await addProvider.scrollIntoView();
        assert.equal(await addProvider.getText(), '添加供应商');
        assert.equal(
            await browser.execute(() => {
                const action = document.querySelector(
                    '[data-testid="settings-add-custom-provider-button"]'
                );
                const rows = document.querySelectorAll('.provider-card');
                return (
                    action.closest('.settings-scrollbar') !== null &&
                    rows[rows.length - 1]?.nextElementSibling === action
                );
            }),
            true
        );
        await addProvider.click();
        const dialog = await browser.$('[role="dialog"]');
        await dialog.waitForDisplayed();
        assert((await dialog.getText()).includes('添加自定义服务商'));
        await (await dialog.$('button=取消')).click();
        await dialog.waitForDisplayed({ reverse: true });

        await (await waitForTestIdDisplayed('settings-nav-mcp-tools')).click();
        const emptyState = await waitForTestIdDisplayed('empty-state');
        await (await emptyState.$('button=添加服务器')).click();
        const addServer = await waitForTestIdDisplayed('settings-add-mcp-server-button');
        await addServer.scrollIntoView();
        assert.equal(await addServer.getText(), '添加服务器');
        assert.equal(
            await browser.execute(() => {
                const action = document.querySelector(
                    '[data-testid="settings-add-mcp-server-button"]'
                );
                return (
                    action.closest('.settings-scrollbar') !== null &&
                    action.parentElement.lastElementChild === action
                );
            }),
            true
        );
        await addServer.click();
        await (await browser.$('input[placeholder="服务器名称"]')).waitForDisplayed();
    });
});
