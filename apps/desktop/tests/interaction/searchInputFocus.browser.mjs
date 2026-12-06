import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// #881: Native browser insertion must keep the first key and the editor selection.
// CDP composition below exercises Chromium, not a Windows input-method service.
const root = fileURLToPath(new URL('../..', import.meta.url)).replaceAll('\\', '/');
const require = createRequire(`${root}/package.json`);
const { build } = require('esbuild');
const { chromium } = require('@playwright/test');
const { outputFiles } = await build({
    absWorkingDir: root,
    stdin: {
        contents: `
            import { Editor } from '@tiptap/core';
            import StarterKit from '@tiptap/starter-kit';
            import { createSearchInputFocus } from './src/views/SearchView/composables/searchInputFocus';
            const editor = new Editor({element: document.querySelector('#editor'), extensions: [StarterKit]});
            const focus = createSearchInputFocus({available: () => true, focus: () => editor.view.focus()});
            window.addEventListener('keydown', focus.handleKeyDown, true);
            window.addEventListener('compositionstart', focus.handleCompositionStart, true);
            window.addEventListener('compositionend', focus.handleCompositionEnd, true);
            document.addEventListener('mousedown', focus.handleMouseDown, true);
            window.addEventListener('mousemove', focus.handleMouseMove, true);
            window.addEventListener('mouseup', focus.handleMouseUp, true);
            window.addEventListener('blur', focus.reset);
            window.fixture = {
                draft: () => editor.getText(),
                composing: () => editor.view.composing,
                prepare(text, position) {
                    editor.commands.setContent('<p></p>');
                    editor.commands.insertContent(text);
                    editor.commands.setTextSelection(position ?? text.length + 1);
                    document.querySelector('#reading').focus({preventScroll: true});
                },
            };
        `,
        resolveDir: root,
        loader: 'ts',
    },
    alias: { '@': `${root}/src` },
    bundle: true,
    write: false,
    format: 'iife',
    logLevel: 'warning',
});
const browser = await chromium.launch({
    channel: process.platform === 'win32' ? 'msedge' : undefined,
    headless: true,
});
const page = await browser.newPage();
try {
    await page.route('https://focus.touchai.test/', (route) =>
        route.fulfill({
            contentType: 'text/html',
            body: `<main data-search-input-surface>
            <div id="reading" data-search-input-background tabindex="-1" style="height:180px">Reading area</div>
            <div id="editor"></div><input id="filter" aria-label="Model search">
            <button id="action">Action</button>
        </main>`,
        })
    );
    await page.goto('https://focus.touchai.test/');
    await page.addScriptTag({ content: outputFiles[0].text });

    await test('user starts typing while reading and retains every character at the previous caret', async () => {
        await page.evaluate(() => window.fixture.prepare('Hello world', 7));
        await page.keyboard.type('new ');
        assert.equal(await page.evaluate(() => window.fixture.draft()), 'Hello new world');
        assert.equal(
            await page.locator('.ProseMirror').evaluate((el) => el === document.activeElement),
            true
        );
    });

    await test('user clicks whitespace then types immediately and retains the first character', async () => {
        await page.evaluate(() => window.fixture.prepare('Draft '));
        await page.locator('#reading').click({ position: { x: 300, y: 100 } });
        await page.keyboard.type('abc');
        assert.equal(await page.evaluate(() => window.fixture.draft()), 'Draft abc');
    });

    await test('user composes after leaving reading focus and keeps preedit through a background click', async () => {
        await page.evaluate(() => window.fixture.prepare('Draft '));
        const cdp = await page.context().newCDPSession(page);
        try {
            await cdp.send('Input.dispatchKeyEvent', {
                type: 'rawKeyDown',
                key: 'Process',
                windowsVirtualKeyCode: 229,
            });
            assert.equal(
                await page.locator('.ProseMirror').evaluate((el) => el === document.activeElement),
                true
            );
            await cdp.send('Input.imeSetComposition', {
                text: 'nihao',
                selectionStart: 5,
                selectionEnd: 5,
            });
            assert.equal(await page.evaluate(() => window.fixture.composing()), true);
            await page.locator('#reading').click({ position: { x: 300, y: 100 } });
            assert.equal(await page.evaluate(() => window.fixture.composing()), true);
            await cdp.send('Input.insertText', { text: '你好' });
            assert.equal(await page.evaluate(() => window.fixture.draft()), 'Draft 你好');
        } finally {
            await cdp.detach();
        }
    });

    await test('user searches models and keeps all text in that field', async () => {
        await page.locator('#filter').focus();
        await page.keyboard.type('model');
        assert.equal(await page.locator('#filter').inputValue(), 'model');
        assert.equal(await page.evaluate(() => window.fixture.draft()), 'Draft 你好');
    });
} finally {
    await browser.close();
}
