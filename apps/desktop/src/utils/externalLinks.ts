/** Presentation only; link sanitization and opening remain with their existing owners. */
export function localFilePathFromHref(href: string): string | null {
    const value = href.trim();
    if (/^file:/i.test(value)) {
        try {
            const url = new URL(value);
            const path = decodeURIComponent(url.pathname);
            if (url.hostname) return `\\\\${url.hostname}${path.replace(/\//g, '\\')}`;
            return /^\/[a-z]:\//i.test(path) ? path.slice(1).replace(/\//g, '\\') : path;
        } catch {
            return null;
        }
    }
    if (/^[a-z]:[\\/]/i.test(value) || value.startsWith('\\\\')) return value;
    if (!value || /^[#?]/.test(value) || value.startsWith('//') || /^[a-z][\w+.-]*:/i.test(value)) {
        return null;
    }
    const path = value.split(/[?#]/, 1)[0] ?? '';
    try {
        return decodeURIComponent(path) || null;
    } catch {
        return null;
    }
}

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
