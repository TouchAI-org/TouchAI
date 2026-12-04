import { afterEach, describe, expect, it } from 'vitest';

import { tooltipBoundary, tooltipPresentation } from '@/components/ui/tooltip/presentation';

afterEach(() => {
    document.body.innerHTML = '';
});

function renderSurfaces() {
    document.body.innerHTML = `
        <div class="search-view-container">
            <div data-tooltip-conversation-boundary id="conversation-area"></div>
            <button id="conversation-trigger">Conversation</button>
        </div>
        <section data-tooltip-boundary="window" id="tooltip-window">
            <button id="outside-trigger">Outside</button>
        </section>
    `;
    return {
        conversationTrigger: document.querySelector<HTMLElement>('#conversation-trigger')!,
        outsideTrigger: document.querySelector<HTMLElement>('#outside-trigger')!,
        conversationArea: document.querySelector<HTMLElement>('#conversation-area')!,
        tooltipWindow: document.querySelector<HTMLElement>('#tooltip-window')!,
    };
}

describe('user reads a hint in its owning surface', () => {
    it('user opens a conversation hint then it is constrained below the toolbar and above the composer', () => {
        const { conversationTrigger, conversationArea } = renderSurfaces();
        expect(tooltipBoundary(conversationTrigger)).toBe(conversationArea);
        expect(tooltipPresentation(conversationTrigger, undefined, true)).toEqual({
            collisionBoundary: conversationArea,
            hideWhenDetached: false,
        });
    });

    it('user opens a hint outside a conversation then it does not inherit a detached conversation area', () => {
        const { outsideTrigger, tooltipWindow } = renderSurfaces();
        expect(tooltipBoundary(outsideTrigger)).toBe(tooltipWindow);
        expect(tooltipPresentation(outsideTrigger, undefined, true)).toEqual({
            collisionBoundary: tooltipWindow,
            hideWhenDetached: true,
        });
    });

    it('user opens a hint whose trigger is outside an explicit conversation area then it remains visible', () => {
        const { outsideTrigger, conversationArea, tooltipWindow } = renderSurfaces();
        expect(
            tooltipPresentation(outsideTrigger, [conversationArea, tooltipWindow], true)
        ).toEqual({
            collisionBoundary: [conversationArea, tooltipWindow],
            hideWhenDetached: false,
        });
    });
});
