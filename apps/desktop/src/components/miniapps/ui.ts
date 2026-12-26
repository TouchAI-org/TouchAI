// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import '@/styles/miniapp-ui.css';

import { computed, createApp, h, ref, type VNode } from 'vue';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { installAutoHideScrollbars } from '@/utils/autoHideScrollbars';

import { MINIAPP_THEME_VARIABLES } from './themeTokens';

const controls = Object.freeze({ h, ref, computed, Button, Input, Switch, Badge });
const mounted = new Map<Element, () => void>();
const stopAutoHideScrollbars = installAutoHideScrollbars(document);
let closed = false;
const applied = new Set<string>();
export function applyTheme(
    snapshot: { reducedMotion: boolean; tokens: Record<string, string> } | null
) {
    if (!snapshot || closed) return;
    const root = document.documentElement;
    for (const name of applied) root.style.removeProperty(name);
    applied.clear();
    for (const [name, token] of Object.entries(MINIAPP_THEME_VARIABLES)) {
        const value = snapshot.tokens[name];
        if (!value) continue;
        root.style.setProperty(token, value);
        applied.add(token);
    }
    root.style.setProperty('--motion-duration-scale', snapshot.reducedMotion ? '0' : '1');
    root.toggleAttribute('data-reduced-motion', snapshot.reducedMotion);
}

/** The Vue runtime and primitives execute in the guest document, with no host imports. */
export function mount(
    target: string | Element,
    setup: (ui: typeof controls) => () => VNode | null
): () => void {
    if (closed) throw new Error('INSTANCE_CLOSED');
    const root = typeof target === 'string' ? document.querySelector(target) : target;
    if (
        !(root instanceof Element) ||
        root.ownerDocument !== document ||
        typeof setup !== 'function'
    )
        throw new Error('INVALID_PARAMS');
    if (mounted.has(root) || mounted.size >= 8) throw new Error('MINIAPP_BUSY');
    const app = createApp({ setup: () => setup(controls) });
    const stop = () => {
        if (!mounted.delete(root)) return;
        app.unmount();
    };
    mounted.set(root, stop);
    try {
        app.mount(root);
    } catch (error) {
        stop();
        throw error;
    }
    return stop;
}

addEventListener(
    'pagehide',
    () => {
        closed = true;
        stopAutoHideScrollbars();
        for (const stop of mounted.values()) stop();
    },
    { once: true }
);
