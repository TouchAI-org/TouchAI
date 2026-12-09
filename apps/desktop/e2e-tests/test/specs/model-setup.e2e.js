import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { getAgentFixture } from '../support/agent-fixture.js';
import { focusMain, submitPrompt, waitForAnswer, waitForTurn } from '../support/agent-ui.js';
import {
    callE2eBridge,
    closeSettingsWindow,
    resetSearchSurface,
    switchToWindowContaining,
    switchToWindowWithE2eBridge,
    useInterfaceLanguage,
    useProductFont,
    waitForE2eBridge,
    waitForTestIdDisplayed,
} from '../support/desktop.js';
import { requestModelAdministration } from '../support/model-administration.js';

const reply = '[role="group"]:has([data-reply-empty])';
async function action(text) {
    const button = await $(reply).$(`button=${text}`);
    await button.waitForDisplayed();
    await button.click();
}
async function visibleCard(title, actions) {
    await browser.waitUntil(() =>
        browser.execute(
            (selector, expected) =>
                document.querySelector(selector)?.getAttribute('aria-label') === expected,
            reply,
            title
        )
    );
    const labels = await browser.execute(
        (selector) =>
            [...document.querySelectorAll(`${selector} button`)].map((button) =>
                button.textContent.trim()
            ),
        reply
    );
    assert.deepEqual(labels, actions);
}
async function evidence(name) {
    const destination = path.join(getAgentFixture().appRoot, 'model-setup-evidence');
    fs.mkdirSync(destination, { recursive: true });
    await browser.saveScreenshot(path.join(destination, `${name}.png`));
    return destination;
}

describe('user recovers the original question through model setup in the native application', () => {
    let main;
    let modelId;
    let settings;
    before(async () => {
        await waitForE2eBridge();
        await useInterfaceLanguage('zh-CN');
        await useProductFont();
        main = await browser.getWindowHandle();
    });
    afterEach(async () => {
        try {
            if (settings && (await browser.getWindowHandles()).includes(settings)) {
                await browser.switchToWindow(settings);
                await closeSettingsWindow();
            }
        } finally {
            settings = undefined;
            await switchToWindowWithE2eBridge(main);
            await focusMain();
        }
    });
    after(async () => getAgentFixture().assertHealthy());

    it('user has no models when adding one and setting its default then retries one retained question through the real settings window', async () => {
        const fixture = getAgentFixture();
        // This spec owns a fresh runner database, never the normal handtest runtime.
        fixture.execute('DELETE FROM models');
        await callE2eBridge('refreshE2eModel');
        await resetSearchSurface();
        const prompt = 'E2E recover model setup question';
        await fixture.provider.respond(prompt, { answer: 'E2E recovered model setup answer' });
        await submitPrompt(prompt);
        await visibleCard('暂无可用模型', ['添加模型']);
        assert.equal((await fixture.provider.callsFor(prompt)).length, 0);
        const geometry = await browser.execute((selector) => {
            const card = document.querySelector(selector);
            const empty = card.querySelector('[data-reply-empty]');
            const title = empty.querySelector('p');
            const bubble = document.querySelector('[data-testid="user-message-bubble"] .user-text');
            return {
                widthRatio:
                    card.getBoundingClientRect().width /
                    card.parentElement.getBoundingClientRect().width,
                titleFont: getComputedStyle(title).fontSize,
                bubbleFont: getComputedStyle(bubble).fontSize,
                topPadding: getComputedStyle(empty).paddingTop,
                bottomPadding: getComputedStyle(empty).paddingBottom,
                background: getComputedStyle(card).backgroundColor,
            };
        }, reply);
        assert(Math.abs(geometry.widthRatio - 0.7) < 0.01);
        assert.equal(geometry.titleFont, geometry.bubbleFont);
        assert.equal(geometry.topPadding, '40px');
        assert.equal(geometry.bottomPadding, '40px');
        const folder = await evidence('empty');
        fs.writeFileSync(path.join(folder, 'geometry.json'), JSON.stringify(geometry, null, 2));
        await action('添加模型');
        settings = await switchToWindowContaining('/settings');
        await waitForTestIdDisplayed('settings-provider-header');
        // Settings has its own font loader; settle it before recording the guide's geometry.
        await useProductFont();
        const provider = fixture.query("SELECT id FROM providers WHERE name='E2E Alpha'")[0];
        const model = await requestModelAdministration({
            operation: 'model-create',
            data: {
                provider_id: provider.id,
                model_id: 'e2e-setup',
                name: 'Alpha setup model',
                tool_call: 1,
                context_limit: 32000,
                output_limit: 2048,
            },
        });
        modelId = model.id;
        // Record the rendered button while the real card activates the existing window.
        await browser.execute(() => {
            const samples = [];
            window.__modelSetupSamples = samples;
            window.__modelSetupMotion = {
                reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
                visibilityState: document.visibilityState,
            };
            const start = performance.now();
            function sample() {
                const button = [...document.querySelectorAll('button')].find(
                    (button) =>
                        button.textContent.trim() === '设为默认' &&
                        document.activeElement === button
                );
                if (button) {
                    const rect = button.getBoundingClientRect();
                    samples.push({
                        t: performance.now(),
                        opacity: Number(getComputedStyle(button).opacity),
                        x: rect.x,
                        y: rect.y,
                        width: rect.width,
                        height: rect.height,
                    });
                }
                if (performance.now() - start < 12000) requestAnimationFrame(sample);
            }
            requestAnimationFrame(sample);
        });
        await switchToWindowWithE2eBridge(main);
        await focusMain();
        await visibleCard('暂无默认模型', ['设置默认模型', '手动选择模型']);
        await action('设置默认模型');
        await browser.switchToWindow(settings);
        const reducedMotion = await browser.execute(() => window.__modelSetupMotion.reducedMotion);
        try {
            await browser.waitUntil(() =>
                browser.execute(() => document.activeElement?.textContent?.trim() === '设为默认')
            );
            if (reducedMotion) {
                await browser.waitUntil(
                    () => browser.execute(() => window.__modelSetupSamples.length >= 2),
                    { timeoutMsg: 'The focused default button was not sampled.' }
                );
                const steady = await browser.execute(() => ({
                    focused:
                        document.hasFocus() &&
                        document.activeElement.textContent.trim() === '设为默认',
                    visibilityState: document.visibilityState,
                    opacity: getComputedStyle(document.activeElement).opacity,
                    animations: document.activeElement.getAnimations().length,
                    samples: window.__modelSetupSamples.map((sample) => sample.opacity),
                }));
                assert.equal(steady.focused, true);
                assert.equal(steady.visibilityState, 'visible');
                assert.equal(steady.opacity, '1');
                assert.equal(steady.animations, 0);
                assert(steady.samples.every((opacity) => opacity === 1));
            } else {
                await browser.waitUntil(
                    () =>
                        browser.execute(() => {
                            const samples = window.__modelSetupSamples;
                            let troughs = 0;
                            let low = false;
                            for (const sample of samples) {
                                if (sample.opacity < 0.1 && !low) {
                                    troughs++;
                                    low = true;
                                }
                                if (sample.opacity > 0.9) low = false;
                            }
                            return troughs === 2 && !low;
                        }),
                    { timeoutMsg: 'The default button did not fade out and back twice.' }
                );
            }
        } catch (error) {
            const recording = await browser.execute(() => ({
                ...window.__modelSetupMotion,
                currentVisibilityState: document.visibilityState,
                samples: window.__modelSetupSamples,
            }));
            console.error('Default model guide recording:', JSON.stringify(recording));
            throw error;
        }
        const samples = await browser.execute(() => window.__modelSetupSamples);
        const positions = reducedMotion ? samples : samples.filter((sample) => sample.opacity < 1);
        assert(positions.length > 0);
        for (const sample of positions) {
            for (const dimension of ['x', 'y', 'width', 'height'])
                assert(Math.abs(sample[dimension] - positions[0][dimension]) < 1);
        }
        fs.writeFileSync(path.join(folder, 'default-guide.json'), JSON.stringify(samples, null, 2));
        await evidence('default-guide');
        assert.equal(
            fixture.query('SELECT count(*) AS count FROM models WHERE is_default=1')[0].count,
            0
        );
        await $('button=设为默认').click();
        await browser.waitUntil(
            () =>
                fixture.query('SELECT is_default FROM models WHERE id=?', modelId)[0].is_default ===
                1
        );
        await closeSettingsWindow();
        await switchToWindowWithE2eBridge(main);
        await focusMain();
        await visibleCard('已配置模型', ['重试']);
        await callE2eBridge('setSearchQuery', 'keep my next draft');
        await evidence('ready');
        await action('重试');
        await waitForAnswer('E2E recovered model setup answer');
        await waitForTurn();
        assert.equal((await fixture.provider.callsFor(prompt)).length, 1);
        assert.equal(
            fixture.query('SELECT count(*) AS count FROM message_parts WHERE content=?', prompt)[0]
                .count,
            1
        );
        assert(
            (await $('[data-testid="search-editor-host"] .ProseMirror').getText()).includes(
                'keep my next draft'
            )
        );
        assert.equal(await $(reply).isExisting(), false);
    });

    it('user has no default when dismissing then reopening the model picker can choose a model and continue without changing the default', async () => {
        const fixture = getAgentFixture();
        fixture.execute('UPDATE models SET is_default=0');
        await resetSearchSurface();
        await callE2eBridge('refreshE2eModel');
        const prompt = 'E2E manual model recovery question';
        await fixture.provider.respond(prompt, { answer: 'E2E manual model recovery answer' });
        await submitPrompt(prompt);
        await visibleCard('暂无默认模型', ['设置默认模型', '手动选择模型']);
        await action('手动选择模型');
        await $('[data-model-dropdown-popover="true"]').waitForDisplayed();
        await browser.keys('Escape');
        await $('[data-model-dropdown-popover="true"]').waitForExist({ reverse: true });
        assert.equal((await fixture.provider.callsFor(prompt)).length, 0);
        await action('手动选择模型');
        await $('[data-model-dropdown-popover="true"] .model-dropdown-row').waitForDisplayed();
        await evidence('manual-picker');
        await $('[data-model-dropdown-popover="true"] .model-dropdown-row').click();
        await waitForAnswer('E2E manual model recovery answer');
        await waitForTurn();
        assert.equal((await fixture.provider.callsFor(prompt)).length, 1);
        assert.equal(
            fixture.query('SELECT count(*) AS count FROM models WHERE is_default=1')[0].count,
            0
        );
        assert.equal(
            fixture.query('SELECT count(*) AS count FROM message_parts WHERE content=?', prompt)[0]
                .count,
            1
        );
    });
});
