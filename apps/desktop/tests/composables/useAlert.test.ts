// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mountMock, toastMock } = vi.hoisted(() => ({
    mountMock: vi.fn(),
    toastMock: {
        success: vi.fn(() => 'id-success'),
        error: vi.fn(() => 'id-error'),
        warning: vi.fn(() => 'id-warning'),
        info: vi.fn(() => 'id-info'),
        loading: vi.fn(() => 'id-loading'),
        message: vi.fn(() => 'id-undo'),
        dismiss: vi.fn(),
    },
}));

vi.mock('vue', async () => {
    const actual = await vi.importActual<typeof import('vue')>('vue');
    return {
        ...actual,
        createApp: vi.fn(() => ({ mount: mountMock })),
    };
});

vi.mock('vue-sonner', () => ({ toast: toastMock }));

vi.mock('@components/ui/sonner', () => ({ Sonner: { name: 'UiSonner' } }));

let useAlert: typeof import('@/composables/useAlert').useAlert;
let claimSonnerHost: typeof import('@components/ui/sonner/hostRegistry').claimSonnerHost;
let releaseSonnerHost: typeof import('@components/ui/sonner/hostRegistry').releaseSonnerHost;

beforeEach(async () => {
    vi.resetModules();
    ({ useAlert } = await import('@/composables/useAlert'));
    ({ claimSonnerHost, releaseSonnerHost } = await import('@components/ui/sonner/hostRegistry'));
});

afterEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
});

describe('user gets an alert from code that has no component', () => {
    it('user gets a fallback toast host mounted once when no root Sonner is present', () => {
        const alert = useAlert();
        alert.error('Could not save', 5_000);
        alert.success('Saved');

        expect(document.querySelectorAll('#alert-container')).toHaveLength(1);
        expect(mountMock).toHaveBeenCalledTimes(1);
        expect(toastMock.error).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                duration: 5_000,
                componentProps: { message: 'Could not save' },
            })
        );
    });

    it('user shares the existing root Sonner host without mounting a duplicate container', () => {
        const rootOwner = Symbol('root');
        claimSonnerHost(rootOwner);

        try {
            const alert = useAlert();
            alert.success('Saved');

            expect(document.getElementById('alert-container')).toBeNull();
            expect(mountMock).not.toHaveBeenCalled();
            expect(toastMock.success).toHaveBeenCalledTimes(1);
        } finally {
            releaseSonnerHost(rootOwner);
        }
    });

    it('user triggers an undo toast and maps raw errors into concise user categories', () => {
        const alert = useAlert();
        const onUndo = vi.fn();

        alert.undo('Deleted item', onUndo, 5_000, 'Undo');
        expect(toastMock.message).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                duration: 5_000,
                componentProps: expect.objectContaining({
                    message: 'Deleted item',
                    actionLabel: 'Undo',
                    onAction: onUndo,
                    countdownMs: 5_000,
                }),
            })
        );

        alert.errorFrom(new Error('getaddrinfo ENOTFOUND example.com'), {
            network: 'Connection lost',
        });
        expect(toastMock.error).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                componentProps: { message: 'Connection lost' },
            })
        );
    });
});
