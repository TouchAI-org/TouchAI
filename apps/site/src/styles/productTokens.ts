import postcss from 'postcss';
import tailwindTheme from 'tailwindcss/theme.css?raw';

import primitives from '../../../desktop/src/styles/tokens/primitive.css?raw';
import semantics from '../../../desktop/src/styles/tokens/semantic.css?raw';

const productRoles = [
    '--font-sans',
    '--font-serif',
    '--font-mono',
    '--radius-xs',
    '--radius-md',
    '--radius-lg',
    '--radius-window',
    '--color-background-primary',
    '--color-foreground',
    '--color-secondary',
    '--color-border',
    '--color-text-info',
    '--color-text-tertiary',
    '--color-model-logo-border',
    '--color-blue-100',
    '--color-blue-700',
    '--color-search-surface',
    '--color-search-text',
    '--color-search-muted',
    '--color-search-border',
    '--color-search-selected',
    '--color-search-control',
    '--color-keycap',
    '--color-keycap-foreground',
    '--color-markdown-body',
    '--color-markdown-heading',
    '--color-message-foreground',
    '--color-message-detail',
    '--color-message-muted',
    '--color-message-border',
    '--color-message-action',
    '--color-conversation-toolbar',
    '--color-overlay-fade',
    '--shadow-window',
    '--shadow-window-stroke',
];

export function createProductTokenStyle(): string {
    const tokens = new Map<string, string>();
    for (const source of [tailwindTheme, primitives, semantics]) {
        postcss.parse(source).walkDecls(/^--/, ({ prop, value }) => {
            tokens.set(prop, value);
        });
    }

    const included = new Set<string>();
    const include = (name: string) => {
        if (included.has(name)) return;
        const value = tokens.get(name);
        if (value === undefined) throw new Error(`Missing desktop product token: ${name}`);
        included.add(name);
        for (const match of value.matchAll(/var\(\s*(--[\w-]+)/g)) include(match[1]!);
    };
    productRoles.forEach(include);

    const rule = postcss.rule({ selector: '.taw' });
    for (const name of included) rule.append({ prop: name, value: tokens.get(name)! });
    return rule.toString();
}
