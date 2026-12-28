/**
 * User-visible queue state and editor gestures shared by the queue/steer specs.
 */
import { callE2eBridge } from './desktop.js';

const DEFAULT_TIMEOUT_MS = 15000;
const PRIMARY_MODIFIER_KEY = process.platform === 'darwin' ? '\uE03D' : '\uE009';

export async function editorElement() {
    const editor = await $("[data-testid='search-editor-host'] .ProseMirror");
    await editor.waitForDisplayed();
    return editor;
}

function normalizeEditorText(text) {
    return String(text ?? '')
        .replace(/\s+/g, ' ')
        .trim();
}

export async function fillSearchDraft(text) {
    await callE2eBridge('setSearchQuery', text);
    const expected = normalizeEditorText(text);
    await browser.waitUntil(
        async () => normalizeEditorText(await (await editorElement()).getText()) === expected,
        {
            timeoutMsg: `The editor did not hold the complete draft: ${JSON.stringify(text)}`,
        }
    );
}

/**
 * Submit through the real keyboard path.
 *
 * The semantic intent is deliberately not encoded here: a spec passes the
 * physical chord so it can prove which setting the running app applied.
 */
export async function pressEditorKey(value, { modified = false, shift = false } = {}) {
    const editor = await editorElement();
    await editor.click();
    const modifiers = [modified ? PRIMARY_MODIFIER_KEY : null, shift ? '\uE008' : null].filter(
        Boolean
    );
    await browser.performActions([
        {
            type: 'key',
            id: 'queue-steer-keyboard',
            actions: [
                ...modifiers.map((modifier) => ({ type: 'keyDown', value: modifier })),
                { type: 'keyDown', value },
                { type: 'keyUp', value },
                ...modifiers.reverse().map((modifier) => ({ type: 'keyUp', value: modifier })),
            ],
        },
    ]);
    await browser.releaseActions();
}

export async function submitSearchDraft(chord) {
    await pressEditorKey('\uE006', { modified: chord === 'modified' });
    await browser.waitUntil(async () => (await (await editorElement()).getText()).trim() === '', {
        timeoutMsg: `Submitting with ${chord} Enter left the prompt in the editor.`,
    });
}

export async function readConversationMessages() {
    return browser.execute(() => {
        const colorCanvas = document.createElement('canvas');
        colorCanvas.width = 1;
        colorCanvas.height = 1;
        const colorContext = colorCanvas.getContext('2d', { willReadFrequently: true });
        const comparableColor = (color) => {
            if (!color || !colorContext) return null;
            const probe = document.createElement('span');
            probe.style.color = color;
            probe.style.display = 'none';
            document.body.append(probe);
            const resolvedColor = getComputedStyle(probe).color;
            probe.remove();
            colorContext.clearRect(0, 0, 1, 1);
            colorContext.fillStyle = resolvedColor;
            colorContext.fillRect(0, 0, 1, 1);
            const [red, green, blue] = colorContext.getImageData(0, 0, 1, 1).data;
            return `rgb(${red}, ${green}, ${blue})`;
        };
        const tokens = getComputedStyle(document.documentElement);
        const mutedColorRgb = comparableColor(tokens.getPropertyValue('--color-message-muted'));
        const messageForegroundColorRgb = comparableColor(
            tokens.getPropertyValue('--color-message-foreground')
        );

        return [...document.querySelectorAll('[data-message-id]')].map((node, index) => {
            // Delivered steers are nested inside the assistant's activity. Read
            // only this message's controls so its ancestor cannot impersonate it.
            const ownedElements = (selector) =>
                [...node.querySelectorAll(selector)].filter(
                    (element) => element.closest('[data-message-id]') === node
                );
            const ownedElement = (selector) => ownedElements(selector)[0] ?? null;
            const pendingBubble = ownedElement('[data-pending-delivery]');
            const bubble = ownedElement('[data-testid="user-message-bubble"]');
            const textElement = ownedElement('.user-text');
            const expandToggle = ownedElement('[data-testid="user-message-expand-toggle"]');
            const pendingActions = ownedElement('[data-testid="pending-message-actions"]');
            const run = node.closest('[data-run-process]');
            const style = bubble ? getComputedStyle(bubble) : null;
            const textStyle = textElement ? getComputedStyle(textElement) : null;
            const pendingActionsStyle = pendingActions ? getComputedStyle(pendingActions) : null;

            return {
                index,
                id: node.getAttribute('data-message-id'),
                role: node.getAttribute('data-message-role') ?? (bubble ? 'user' : null),
                runMessageId:
                    run?.closest('[data-message-id]')?.getAttribute('data-message-id') ?? null,
                text: textElement?.textContent?.trim() ?? null,
                textColor: textStyle?.color ?? null,
                textColorRgb: comparableColor(textStyle?.color),
                mutedColorRgb,
                messageForegroundColorRgb,
                pendingDelivery: pendingBubble?.getAttribute('data-pending-delivery') ?? null,
                borderStyle: style?.borderTopStyle ?? null,
                borderColor: style?.borderTopColor ?? null,
                borderColorRgb: comparableColor(style?.borderTopColor),
                backgroundColor: style?.backgroundColor ?? null,
                editing: pendingBubble?.getAttribute('data-editing') === 'true',
                hasPendingActions: Boolean(pendingActions),
                pendingActionText: pendingActions?.textContent?.trim() ?? null,
                pendingActionColor: pendingActionsStyle?.color ?? null,
                pendingActionColorRgb: comparableColor(pendingActionsStyle?.color),
                pendingActionIconCount: pendingActions
                    ? pendingActions.querySelectorAll('svg.app-icon').length
                    : 0,
                editingStatus:
                    ownedElement(
                        '[data-testid="pending-message-edit-status"]'
                    )?.textContent?.trim() ?? null,
                hasCancelEdit: Boolean(ownedElement('[data-testid="pending-message-cancel-edit"]')),
                hasSendNow: Boolean(ownedElement('[data-testid="pending-message-send-now"]')),
                sendNowLabel:
                    ownedElement('[data-testid="pending-message-send-now"]')?.getAttribute(
                        'aria-label'
                    ) ?? null,
                hasEdit: Boolean(ownedElement('[data-testid="pending-message-edit"]')),
                hasRemove: Boolean(ownedElement('[data-testid="pending-message-remove"]')),
                hasExpandToggle: Boolean(expandToggle),
                expanded: expandToggle?.getAttribute('aria-expanded') ?? null,
                collapsed: textElement?.getAttribute('data-collapsed') === 'true',
                lineClamp: textStyle?.webkitLineClamp ?? null,
                textClientHeight: textElement?.clientHeight ?? null,
                textScrollHeight: textElement?.scrollHeight ?? null,
                actionLabels: ownedElements('button[aria-label]').map((button) =>
                    button.getAttribute('aria-label')
                ),
                loading: Boolean(ownedElement('[data-run-process][aria-busy="true"]')),
            };
        });
    });
}

export async function waitForConversation(predicate, message, timeoutMs = DEFAULT_TIMEOUT_MS) {
    let lastState = [];
    try {
        await browser.waitUntil(
            async () => {
                lastState = await readConversationMessages();
                return predicate(lastState);
            },
            { timeout: timeoutMs, timeoutMsg: message }
        );
    } catch (error) {
        throw new Error(`${message}\nLast conversation state: ${JSON.stringify(lastState)}`, {
            cause: error,
        });
    }
    return lastState;
}

export function pendingMessages(state) {
    return state.filter((message) => message.pendingDelivery !== null);
}

export function messageByText(state, text) {
    const expected = normalizeEditorText(text);
    return state.find((message) => normalizeEditorText(message.text) === expected) ?? null;
}

export function loadingMessage(state) {
    return state.find((message) => message.loading) ?? null;
}

export async function clickMessageAction(message, testId) {
    const action = await $(`[data-message-id="${message.id}"] [data-testid="${testId}"]`);
    const wheel = await browser.execute((element) => {
        const viewport = element.closest('[data-slot="message-scroller-viewport"]');
        if (!viewport) return null;
        const viewportRect = viewport.getBoundingClientRect();
        const actionRect = element.getBoundingClientRect();
        return {
            x: Math.round(viewportRect.left + viewportRect.width / 2),
            y: Math.round(viewportRect.top + viewportRect.height / 2),
            deltaY: Math.round(
                actionRect.top +
                    actionRect.height / 2 -
                    (viewportRect.top + viewportRect.height / 2)
            ),
        };
    }, action);
    if (!wheel) {
        throw new Error(`The ${testId} action did not belong to a conversation scroll area.`);
    }
    if (wheel.deltaY !== 0) {
        await browser.performActions([
            {
                type: 'wheel',
                id: 'queue-action-scroll',
                actions: [
                    {
                        type: 'scroll',
                        origin: 'viewport',
                        x: wheel.x,
                        y: wheel.y,
                        deltaX: 0,
                        deltaY: wheel.deltaY,
                        duration: 0,
                    },
                ],
            },
        ]);
        await browser.releaseActions();
    }
    await action.waitForClickable();
    let previousRect;
    await browser.waitUntil(
        async () => {
            const current = await browser.execute((element) => {
                const row = element.closest('[data-queue-message]') ?? element;
                const { top, right, bottom, left } = element.getBoundingClientRect();
                return {
                    rect: { top, right, bottom, left },
                    animating: row
                        .getAnimations({ subtree: true })
                        .some(
                            (animation) => animation.pending || animation.playState === 'running'
                        ),
                };
            }, action);
            const stable = Object.entries(current.rect).every(
                ([coordinate, value]) => value === previousRect?.[coordinate]
            );
            previousRect = current.rect;
            return stable && !current.animating;
        },
        {
            timeout: 5000,
            interval: 50,
            timeoutMsg: `The ${testId} action did not settle in a stable position before clicking.`,
        }
    );
    let hitTarget;
    try {
        await browser.waitUntil(
            async () => {
                hitTarget = await browser.execute((element) => {
                    const rect = element.getBoundingClientRect();
                    const clickFractions = [0.5, 0.2, 0.8];
                    for (const yFraction of clickFractions) {
                        for (const xFraction of clickFractions) {
                            const x = rect.left + rect.width * xFraction;
                            const y = rect.top + rect.height * yFraction;
                            const target = document.elementFromPoint(x, y);
                            if (target && (target === element || element.contains(target))) {
                                return {
                                    hitsAction: true,
                                    x: Math.round(x),
                                    y: Math.round(y),
                                };
                            }
                        }
                    }
                    const target = document.elementFromPoint(
                        rect.left + rect.width / 2,
                        rect.top + rect.height / 2
                    );
                    return {
                        hitsAction: false,
                        target: target?.outerHTML?.slice(0, 240) ?? null,
                        rect: {
                            top: rect.top,
                            right: rect.right,
                            bottom: rect.bottom,
                            left: rect.left,
                        },
                    };
                }, action);
                return hitTarget.hitsAction;
            },
            { timeout: 5000, interval: 50 }
        );
    } catch (error) {
        throw new Error(
            `The ${testId} action stayed covered before clicking: ${JSON.stringify(hitTarget)}.`,
            { cause: error }
        );
    }
    const clickToken = `${message.id}:${testId}:${Date.now()}`;
    await browser.execute(
        (element, token) => {
            window.__touchaiE2eMessageActionClick = null;
            element.addEventListener(
                'click',
                () => {
                    window.__touchaiE2eMessageActionClick = token;
                },
                { once: true }
            );
        },
        action,
        clickToken
    );
    try {
        await browser.performActions([
            {
                type: 'pointer',
                id: 'queue-message-action-click',
                parameters: { pointerType: 'mouse' },
                actions: [
                    {
                        type: 'pointerMove',
                        duration: 0,
                        origin: 'viewport',
                        x: hitTarget.x,
                        y: hitTarget.y,
                    },
                    { type: 'pointerDown', button: 0 },
                    { type: 'pointerUp', button: 0 },
                ],
            },
        ]);
    } finally {
        await browser.releaseActions();
    }
    await browser.waitUntil(
        () =>
            browser.execute((token) => window.__touchaiE2eMessageActionClick === token, clickToken),
        {
            timeout: 3000,
            interval: 50,
            timeoutMsg: `The ${testId} action did not receive a user click event.`,
        }
    );
}

export async function hoverPendingAction(message, testId) {
    const action = await $(`[data-message-id="${message.id}"] [data-testid="${testId}"]`);
    await action.waitForDisplayed();
    await action.moveTo();
    await browser.waitUntil(
        () =>
            browser.execute(
                (target) =>
                    target.matches(':hover') &&
                    target
                        .getAnimations({ subtree: true })
                        .every(
                            (animation) => !animation.pending && animation.playState !== 'running'
                        ),
                action
            ),
        { timeoutMsg: `The ${testId} action did not reach its settled hover state.` }
    );
    return action;
}

export async function backgroundColorOf(element) {
    return browser.execute((target) => getComputedStyle(target).backgroundColor, element);
}

export async function dragQueuedMessage(source, target, beforeDrop) {
    const sourceBubble = await $(
        `[data-message-id="${source.id}"] [data-pending-delivery="queue"]`
    );
    const targetBubble = await $(
        `[data-message-id="${target.id}"] [data-pending-delivery="queue"]`
    );
    await sourceBubble.scrollIntoView();
    let settledRects;
    await browser.waitUntil(
        async () => {
            const rects = await browser.execute(
                (...elements) =>
                    elements.map((element) => {
                        const { left, top, width, height } = element.getBoundingClientRect();
                        return { left, top, width, height };
                    }),
                sourceBubble,
                targetBubble
            );
            const stable = rects.every((rect, index) =>
                ['left', 'top', 'width', 'height'].every(
                    (coordinate) => rect[coordinate] === settledRects?.[index]?.[coordinate]
                )
            );
            settledRects = rects;
            return stable;
        },
        { timeoutMsg: 'The queued-message drag targets did not reach stable positions.' }
    );

    const [sourceRect] = settledRects;
    const sourceX = Math.round(sourceRect.left + sourceRect.width / 2);
    const sourceY = Math.round(sourceRect.top + sourceRect.height / 2);
    try {
        await browser.performActions([
            {
                type: 'pointer',
                id: 'pending-queue-drag',
                parameters: { pointerType: 'mouse' },
                actions: [
                    {
                        type: 'pointerMove',
                        duration: 0,
                        origin: 'viewport',
                        x: sourceX,
                        y: sourceY,
                    },
                    { type: 'pointerDown', button: 0 },
                    { type: 'pause', duration: 150 },
                    {
                        type: 'pointerMove',
                        duration: 120,
                        origin: 'viewport',
                        x: sourceX,
                        y: sourceY - 12,
                    },
                ],
            },
        ]);

        // Sortable creates the fallback clone on a zero-delay task after the
        // tolerance is crossed. Wait for that state before moving to the target;
        // otherwise a fast WebDriver action sequence can finish before the
        // first drag-over interval receives a usable pointer position.
        await browser.waitUntil(
            () =>
                browser.execute(() =>
                    Array.from(document.querySelectorAll('.sortable-fallback')).some((element) => {
                        const style = getComputedStyle(element);
                        return (
                            style.display !== 'none' &&
                            style.visibility !== 'hidden' &&
                            Number.parseFloat(style.opacity) > 0
                        );
                    })
                ),
            {
                timeout: 5000,
                interval: 50,
                timeoutMsg: 'The queued-message drag ghost did not become active.',
            }
        );

        let expectedSourceIndex = await browser.execute((sourceId) => {
            const list = document.querySelector('[data-testid="pending-queue-list"]');
            if (!list) return -1;
            return Array.from(list.children)
                .filter((element) => element.hasAttribute('data-queue-message'))
                .findIndex((element) => element.getAttribute('data-queue-message') === sourceId);
        }, source.id);
        const targetIndex = await browser.execute((targetId) => {
            const list = document.querySelector('[data-testid="pending-queue-list"]');
            if (!list) return -1;
            return Array.from(list.children)
                .filter((element) => element.hasAttribute('data-queue-message'))
                .findIndex((element) => element.getAttribute('data-queue-message') === targetId);
        }, target.id);
        if (expectedSourceIndex < 0 || targetIndex < 0 || expectedSourceIndex === targetIndex) {
            throw new Error(
                `The queued-message drag order was invalid: source=${expectedSourceIndex}, target=${targetIndex}.`
            );
        }

        const direction = Math.sign(targetIndex - expectedSourceIndex);
        while (expectedSourceIndex !== targetIndex) {
            const dropPoint = await browser.execute(
                (sourceId, stepDirection) => {
                    const list = document.querySelector('[data-testid="pending-queue-list"]');
                    if (!list) return null;
                    const items = Array.from(list.children).filter((element) =>
                        element.hasAttribute('data-queue-message')
                    );
                    const sourceIndex = items.findIndex(
                        (element) => element.getAttribute('data-queue-message') === sourceId
                    );
                    const adjacentItem = items[sourceIndex + stepDirection];
                    const handle = adjacentItem?.querySelector('[data-queue-drag-handle]');
                    if (!handle) return null;

                    const { left, top, width, height } = handle.getBoundingClientRect();
                    const x = Math.round(left + width / 2);
                    const fractions = stepDirection < 0 ? [0.4, 0.35, 0.45] : [0.6, 0.65, 0.55];
                    for (const fraction of fractions) {
                        const y = Math.round(top + height * fraction);
                        if (
                            document.elementFromPoint(x, y)?.closest('[data-queue-drag-handle]') ===
                            handle
                        ) {
                            return { x, y, fraction };
                        }
                    }
                    return null;
                },
                source.id,
                direction
            );
            if (!dropPoint) {
                throw new Error(
                    `The adjacent queue row has no unobstructed drag point at index ${expectedSourceIndex + direction}.`
                );
            }

            await browser.performActions([
                {
                    type: 'pointer',
                    id: 'pending-queue-drag',
                    parameters: { pointerType: 'mouse' },
                    actions: [
                        {
                            type: 'pointerMove',
                            duration: 180,
                            origin: 'viewport',
                            x: dropPoint.x,
                            y: dropPoint.y,
                        },
                        { type: 'pause', duration: 120 },
                    ],
                },
            ]);

            expectedSourceIndex += direction;
            await browser.waitUntil(
                () =>
                    browser.execute(
                        (sourceId, index) => {
                            const list = document.querySelector(
                                '[data-testid="pending-queue-list"]'
                            );
                            if (!list) return false;
                            const items = Array.from(list.children).filter((element) =>
                                element.hasAttribute('data-queue-message')
                            );
                            return items[index]?.getAttribute('data-queue-message') === sourceId;
                        },
                        source.id,
                        expectedSourceIndex
                    ),
                {
                    timeout: 5000,
                    interval: 50,
                    timeoutMsg: `The queue did not move its placeholder to index ${expectedSourceIndex}.`,
                }
            );
        }
        await beforeDrop?.();
    } finally {
        try {
            await browser.performActions([
                {
                    type: 'pointer',
                    id: 'pending-queue-drag',
                    actions: [{ type: 'pointerUp', button: 0 }],
                },
            ]);
        } finally {
            await browser.releaseActions();
        }
    }
}
