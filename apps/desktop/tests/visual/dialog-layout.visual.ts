import { expect, test } from '@playwright/test';

for (const surface of ['window', 'settings'] as const) {
    test.describe(`given a dialog in the ${surface}`, () => {
        test.beforeEach(async ({ page }) => {
            if (surface === 'settings') {
                await page.addInitScript(() => {
                    document.addEventListener('DOMContentLoaded', () => {
                        const root = document.createElement('div');
                        root.id = 'settings-modal-root';
                        root.style.cssText = 'position:fixed;inset:24px;pointer-events:none';
                        document.body.append(root);
                    });
                });
            }
        });

        for (const kind of ['status', 'confirmation'] as const) {
            test(`user opens a short ${kind} dialog and sees it centered around its content`, async ({
                page,
            }) => {
                await page.goto('/iframe.html?id=primitives-button--variants&viewMode=story');
                await page.evaluate(async (dialogKind) => {
                    const fixturePath = '/tests/visual/fixtures/dialog-layout.ts';
                    const { mountDialog } = await import(fixturePath);
                    mountDialog(dialogKind, 'File unavailable. Check permissions or other apps');
                }, kind);
                const dialog = page.getByRole(kind === 'status' ? 'dialog' : 'alertdialog');
                await expect(dialog).toBeVisible();
                await dialog.evaluate(async (element) => {
                    await document.fonts.ready;
                    await Promise.all(
                        element.getAnimations().map((animation) => animation.finished)
                    );
                });
                for (const viewport of [
                    { width: 1120, height: 700 },
                    { width: 900, height: 600 },
                ]) {
                    await page.setViewportSize(viewport);
                    const bounds = await dialog.boundingBox();
                    expect(bounds).not.toBeNull();
                    expect(bounds!.height).toBeLessThan(viewport.height / 2);
                    expect(bounds!.height).toBeGreaterThan(80);
                    expect(
                        Math.abs(bounds!.y + bounds!.height / 2 - viewport.height / 2)
                    ).toBeLessThan(2);
                    expect(
                        Math.abs(bounds!.x + bounds!.width / 2 - viewport.width / 2)
                    ).toBeLessThan(2);
                }
            });

            test(`user reads a long ${kind} dialog and can scroll to its action without overflowing the window`, async ({
                page,
            }) => {
                await page.setViewportSize({ width: 900, height: 600 });
                await page.goto('/iframe.html?id=primitives-button--variants&viewMode=story');
                await page.evaluate(async (dialogKind) => {
                    const fixturePath = '/tests/visual/fixtures/dialog-layout.ts';
                    const { mountDialog } = await import(fixturePath);
                    mountDialog(
                        dialogKind,
                        Array.from(
                            { length: 120 },
                            () => 'A retained conversation includes its messages and attachments.'
                        ).join(' ')
                    );
                }, kind);
                const dialog = page.getByRole(kind === 'status' ? 'dialog' : 'alertdialog');
                await expect(dialog).toBeVisible();
                await dialog.evaluate(async (element) => {
                    // Late font metrics can move the action after scrollIntoViewIfNeeded.
                    await document.fonts.ready;
                    await Promise.all(
                        element.getAnimations().map((animation) => animation.finished)
                    );
                });
                const bounds = await dialog.boundingBox();
                expect(bounds).not.toBeNull();
                expect(bounds!.y).toBeGreaterThanOrEqual(0);
                expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(600);
                const cancel = dialog.getByRole('button', {
                    name: kind === 'status' ? 'Close' : 'Cancel',
                });
                await cancel.scrollIntoViewIfNeeded();
                await expect(cancel).toBeInViewport();
                await cancel.click();
                await expect(dialog).not.toBeVisible();
            });
        }
    });
}
