export function escapeMarkup(value: string): string {
    return value.replace(
        /[&<>"']/g,
        (character) =>
            ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!
    );
}

export function renderKeyGroup(keys: readonly string[], isMac = false): string {
    if (!keys.length) return '';

    const labels: Record<string, string> = isMac ? { Ctrl: '⌘', Alt: '⌥' } : {};
    const hints = keys
        .map(
            (key) =>
                `<kbd class="key" data-slot="kbd">${escapeMarkup(labels[key] ?? key)}</kbd>`
        )
        .join('');

    return `<kbd class="kc" data-slot="kbd-group">${hints}</kbd>`;
}
