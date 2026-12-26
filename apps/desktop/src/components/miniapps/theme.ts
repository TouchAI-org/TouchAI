// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { z } from 'zod';

import { MiniappContractError } from '@/types/miniapp/errors';
import { copyBoundedJson, freezeJson, hasControlCharacters } from '@/types/miniapp/json';

import { MINIAPP_THEME_VARIABLES } from './themeTokens';
export { MINIAPP_THEME_VARIABLES } from './themeTokens';

export type MiniappThemeVariable = keyof typeof MINIAPP_THEME_VARIABLES;
export type MiniappThemeMode = 'light' | 'dark';

export interface MiniappThemeSnapshot {
    readonly contractVersion: 1;
    readonly revision: string;
    readonly mode: MiniappThemeMode;
    readonly locale: string;
    readonly reducedMotion: boolean;
    readonly tokens: Readonly<Partial<Record<MiniappThemeVariable, string>>>;
}

export interface MiniappThemeSource {
    readonly [name: string]: string | undefined;
}

export interface MiniappThemeBinding {
    update(snapshot: MiniappThemeSnapshot): void;
    dispose(): void;
}

const snapshotSchema = z
    .object({
        contractVersion: z.literal(1),
        revision: z.string().regex(/^[a-zA-Z0-9._:-]{1,96}$/u),
        mode: z.enum(['light', 'dark']),
        locale: z.string().regex(/^[a-zA-Z0-9-]{2,32}$/u),
        reducedMotion: z.boolean(),
        tokens: z.record(z.string(), z.string().min(1).max(512)),
    })
    .strict();

function invalidTheme(): never {
    throw new MiniappContractError('INVALID_PARAMS', [
        { path: 'theme', reason: 'invalid-theme-snapshot' },
    ]);
}

function validateValue(name: string, value: string, parser: CSSStyleDeclaration): string {
    const normalized = value.replace(/[\r\n\t]/gu, ' ').trim();
    if (
        !normalized ||
        hasControlCharacters(normalized) ||
        /[;{}<>\\!]/u.test(normalized) ||
        normalized.includes('/*') ||
        /\b(?:var|env|attr|url|expression)\s*\(/iu.test(normalized) ||
        /^(?:inherit|initial|unset|revert|revert-layer|currentcolor)$/iu.test(normalized)
    )
        invalidTheme();
    // The browser parses the actual CSS type. The guards above only restrict unresolved/external values.
    const property = name.startsWith('--touchai-color-')
        ? 'color'
        : name.startsWith('--touchai-font-')
          ? 'font-family'
          : 'border-radius';
    parser.removeProperty(property);
    parser.setProperty(property, normalized);
    if (!parser.getPropertyValue(property)) invalidTheme();
    return normalized;
}

export function validateMiniappThemeSnapshot(
    source: unknown,
    owner: Document = document
): MiniappThemeSnapshot {
    const parsed = snapshotSchema.safeParse(copyBoundedJson(source, 'INVALID_PARAMS'));
    if (!parsed.success) invalidTheme();
    const tokens: Partial<Record<MiniappThemeVariable, string>> = {};
    const parser = owner.createElement('span').style;
    for (const [name, value] of Object.entries(parsed.data.tokens)) {
        if (!Object.prototype.hasOwnProperty.call(MINIAPP_THEME_VARIABLES, name)) invalidTheme();
        tokens[name as MiniappThemeVariable] = validateValue(name, value, parser);
    }
    return freezeJson({ ...parsed.data, tokens });
}

/** Maps only the public, resolved TouchAI token aliases; no stylesheet or selector is copied. */
export function createMiniappThemeSnapshot(
    source: MiniappThemeSource,
    metadata: Pick<MiniappThemeSnapshot, 'revision' | 'mode' | 'locale' | 'reducedMotion'>,
    owner: Document = document
): MiniappThemeSnapshot {
    const tokens: Partial<Record<MiniappThemeVariable, string>> = {};
    for (const [publicName, sourceName] of Object.entries(MINIAPP_THEME_VARIABLES) as [
        MiniappThemeVariable,
        (typeof MINIAPP_THEME_VARIABLES)[MiniappThemeVariable],
    ][]) {
        const descriptor = Object.getOwnPropertyDescriptor(source, sourceName);
        if (!descriptor) continue;
        if (!('value' in descriptor)) invalidTheme();
        const value: unknown = descriptor.value;
        if (value !== undefined) {
            if (typeof value !== 'string') invalidTheme();
            if (value.trim() !== '') tokens[publicName] = value;
        }
    }
    return validateMiniappThemeSnapshot({ contractVersion: 1, ...metadata, tokens }, owner);
}

/** The shared renderer owns update subscriptions; this function only reads one current snapshot. */
export function readMiniappThemeSnapshot(
    root: HTMLElement,
    metadata: Pick<MiniappThemeSnapshot, 'revision' | 'mode' | 'locale' | 'reducedMotion'>
): MiniappThemeSnapshot {
    const view = root.ownerDocument.defaultView;
    if (!view) invalidTheme();
    const computed = view.getComputedStyle(root);
    const source = Object.fromEntries(
        Object.values(MINIAPP_THEME_VARIABLES).map((name) => [
            name,
            computed.getPropertyValue(name),
        ])
    );
    return createMiniappThemeSnapshot(source, metadata, root.ownerDocument);
}

/** Applies namespaced variables to an app root and never writes classes, body styles or reset CSS. */
export function bindMiniappTheme(
    root: HTMLElement,
    initial: MiniappThemeSnapshot
): MiniappThemeBinding {
    type Declaration = { value: string; priority: string };
    const previous = new Map<MiniappThemeVariable, Declaration>();
    const applied = new Map<MiniappThemeVariable, Declaration>();
    let disposed = false;
    const read = (name: MiniappThemeVariable): Declaration => ({
        value: root.style.getPropertyValue(name),
        priority: root.style.getPropertyPriority(name),
    });
    const restore = (name: MiniappThemeVariable) => {
        const current = read(name);
        const last = applied.get(name);
        if (last && current.value === last.value && current.priority === last.priority) {
            const original = previous.get(name)!;
            if (original.value) root.style.setProperty(name, original.value, original.priority);
            else root.style.removeProperty(name);
        }
        previous.delete(name);
        applied.delete(name);
    };
    const apply = (input: MiniappThemeSnapshot) => {
        if (disposed) throw new MiniappContractError('APP_UNAVAILABLE');
        const snapshot = validateMiniappThemeSnapshot(input, root.ownerDocument);
        for (const name of applied.keys()) {
            if (snapshot.tokens[name] === undefined) restore(name);
        }
        for (const [name, value] of Object.entries(snapshot.tokens) as [
            MiniappThemeVariable,
            string,
        ][]) {
            if (!previous.has(name)) previous.set(name, read(name));
            root.style.setProperty(name, value);
            applied.set(name, read(name));
        }
    };
    apply(initial);
    return {
        update(snapshot) {
            apply(snapshot);
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            for (const name of applied.keys()) restore(name);
        },
    };
}
