export function closestAnchor(target: EventTarget | null): HTMLAnchorElement | null {
    if (!(target instanceof Node)) {
        return null;
    }

    const element = target instanceof Element ? target : target.parentElement;
    const anchor = element?.closest('a[href]');
    return anchor instanceof HTMLAnchorElement ? anchor : null;
}

export function selectionIntersectsElement(element: Element): boolean {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        return false;
    }

    for (let index = 0; index < selection.rangeCount; index += 1) {
        if (selection.getRangeAt(index).intersectsNode(element)) {
            return true;
        }
    }

    return false;
}
