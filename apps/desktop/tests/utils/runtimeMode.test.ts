import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getRuntimeInfoMock } = vi.hoisted(() => ({
    getRuntimeInfoMock: vi.fn(),
}));

vi.mock('@/platform/native', () => ({
    native: {
        runtime: {
            getRuntimeInfo: getRuntimeInfoMock,
        },
    },
}));

describe('user gets the normal runtime unless the backend reports an e2e run', () => {
    let isE2eTestMode: typeof import('@/platform/native/runtimeMode').isE2eTestMode;

    beforeEach(async () => {
        vi.resetModules();
        getRuntimeInfoMock.mockReset();
        ({ isE2eTestMode } = await import('@/platform/native/runtimeMode'));
    });

    it('user gets normal mode when the runtime information cannot be read', async () => {
        getRuntimeInfoMock.mockRejectedValue(new Error('ipc unavailable'));

        await expect(isE2eTestMode()).resolves.toBe(false);
    });

    it('user gets e2e mode when the backend reports it', async () => {
        getRuntimeInfoMock.mockResolvedValue({ isE2eTestMode: true });

        await expect(isE2eTestMode()).resolves.toBe(true);
    });
});
