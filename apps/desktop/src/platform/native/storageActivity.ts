import { log } from '@/platform/diagnostics';

import { storage } from './storage';

interface SharedActivity {
    users: number;
    grant: Promise<string>;
}

let currentActivity: SharedActivity | null = null;

export async function acquireStorageActivity(paths?: string[]): Promise<() => Promise<void>> {
    if (paths !== undefined) {
        const activityId = await storage.hold([...new Set(paths)]);
        let released = false;
        return async () => {
            if (released) return;
            released = true;
            await storage.release(activityId);
        };
    }
    const activity = currentActivity ?? { users: 0, grant: storage.hold() };
    currentActivity = activity;
    activity.users++;
    let activityId: string;
    try {
        activityId = await activity.grant;
    } catch (error) {
        activity.users--;
        if (currentActivity === activity && activity.users === 0) currentActivity = null;
        throw error;
    }
    let released = false;
    return async () => {
        if (released) return;
        released = true;
        activity.users--;
        if (activity.users !== 0) return;
        if (currentActivity === activity) currentActivity = null;
        await storage.release(activityId);
    };
}

export async function retainStoragePaths(paths: string[]): Promise<(() => Promise<void>) | null> {
    const unique = [...new Set(paths)];
    if (unique.length === 0) return null;
    const id = await storage.pinPaths(unique);
    let released = false;
    return async () => {
        if (released) return;
        await storage.release(id);
        released = true;
    };
}

export async function withStorageActivity<T>(operation: () => Promise<T>): Promise<T> {
    const release = await acquireStorageActivity();
    let value: T;
    try {
        value = await operation();
    } catch (error) {
        await release().catch((releaseError) => {
            log.error('[Storage] Failed to release storage activity', releaseError);
        });
        throw error;
    }
    await release();
    return value;
}
