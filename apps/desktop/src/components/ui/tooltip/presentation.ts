export const tooltipSurfaceClass =
    'custom-scrollbar-thin rounded-control border border-tooltip-border bg-tooltip px-2.5 py-1.5 font-serif text-xs leading-5 font-normal text-tooltip-foreground shadow-tooltip';

export const tooltipPositioning = {
    sideOffset: 6,
    collisionPadding: 8,
    sticky: 'always' as const,
    hideWhenDetached: true,
};

export function tooltipBoundary(trigger?: HTMLElement) {
    return (
        trigger?.closest(
            '[data-tooltip-boundary], [data-search-overlay-host], .search-view-surface-card, .tray-menu-container'
        ) ??
        // Teleported controls still use the window's content boundary.
        document.querySelector('[data-tooltip-boundary="window"]') ??
        trigger?.closest('.window-shell') ??
        document.querySelector('.search-view-surface-card, .window-shell, .tray-menu-container') ??
        undefined
    );
}
