// Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/tooltip/presentation.ts
export const tooltipSurfaceClass =
    'rounded-control border border-tooltip-border bg-tooltip px-2.5 py-1.5 font-serif text-xs leading-5 font-normal text-tooltip-foreground shadow-tooltip';

export const tooltipPositioning = {
    sideOffset: 6,
    collisionPadding: 8,
    sticky: 'always' as const,
    hideWhenDetached: true,
};

function conversationTooltipBoundary(trigger?: HTMLElement): HTMLElement | undefined {
    const container = trigger?.closest<HTMLElement>('.search-view-container');
    return (
        container?.querySelector<HTMLElement>('[data-tooltip-conversation-boundary]') ?? undefined
    );
}

export function tooltipBoundary(trigger?: HTMLElement) {
    const conversationBoundary = conversationTooltipBoundary(trigger);
    if (conversationBoundary) return conversationBoundary;

    const boundary =
        trigger?.closest(
            '[data-tooltip-boundary], [data-search-overlay-host], .search-view-container, .search-view-surface-card, .tray-menu-container'
        ) ??
        // Teleported controls still use the window's content boundary.
        document.querySelector('[data-tooltip-boundary="window"]') ??
        trigger?.closest('.window-shell') ??
        document.querySelector('.search-view-surface-card, .window-shell, .tray-menu-container') ??
        undefined;
    return boundary;
}

type CollisionBoundary = Element | null | Array<Element | null> | undefined;

function includesConversationBoundary(boundary: CollisionBoundary): boolean {
    const elements = Array.isArray(boundary) ? boundary : [boundary];
    return elements.some(
        (element) => element?.hasAttribute('data-tooltip-conversation-boundary') ?? false
    );
}

export function tooltipPresentation(
    trigger: HTMLElement | undefined,
    collisionBoundary: CollisionBoundary,
    hideWhenDetached: boolean
) {
    const boundary = collisionBoundary ?? tooltipBoundary(trigger);
    return {
        collisionBoundary: boundary,
        // Toolbar and composer triggers may sit outside the conversation area that
        // owns their floating surface.
        hideWhenDetached: includesConversationBoundary(boundary) ? false : hideWhenDetached,
    };
}
