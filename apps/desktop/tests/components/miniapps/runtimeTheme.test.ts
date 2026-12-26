import { afterEach, describe, expect, it } from 'vitest';

import { miniappThemeSource } from '@/components/miniapps/runtimeTheme';

const roots: HTMLElement[] = [];
const stops: (() => void)[] = [];
function root() {
    const value = document.createElement('div');
    value.lang = 'zh-CN';
    value.style.setProperty('--color-canvas', '#123456');
    value.style.setProperty('--color-primary', '#654321');
    document.body.append(value);
    roots.push(value);
    return value;
}
afterEach(() => {
    stops.splice(0).forEach((stop) => stop());
    roots.splice(0).forEach((value) => value.remove());
});

describe('given the host publishes Miniapp theme information', () => {
    it('user receives stable public snapshots until an actual host preference changes', () => {
        const host = root();
        const initial = miniappThemeSource.read(host);
        expect(initial.$miniapp).toMatchObject({
            contractVersion: 1,
            mode: 'light',
            locale: 'zh-CN',
            reducedMotion: false,
            tokens: { '--touchai-color-canvas': '#123456', '--touchai-color-accent': '#654321' },
        });
        expect(miniappThemeSource.read(host)).toEqual(initial);
        host.classList.add('dark');
        host.lang = 'en-US';
        host.toggleAttribute('data-reduced-motion', true);
        const changed = miniappThemeSource.read(host);
        expect(changed.$miniapp).toMatchObject({
            mode: 'dark',
            locale: 'en-US',
            reducedMotion: true,
        });
        expect(changed.$miniapp.revision).not.toBe(initial.$miniapp.revision);
        expect(Object.isFrozen(changed.$miniapp.tokens)).toBe(true);
    });

    it('user receives root preference updates until the host subscription is disposed', async () => {
        const host = root();
        const observed: string[] = [];
        const stop = miniappThemeSource.subscribe(
            () => observed.push(miniappThemeSource.read(host).$miniapp.locale),
            host
        );
        stops.push(stop);
        host.lang = 'en-US';
        await new Promise<void>((resolve) => queueMicrotask(resolve));
        expect(observed).toEqual(['en-US']);
        stop();
        host.lang = 'zh-CN';
        await new Promise<void>((resolve) => queueMicrotask(resolve));
        expect(observed).toEqual(['en-US']);
    });
});
