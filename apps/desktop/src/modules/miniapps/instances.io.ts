// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import equal from 'fast-deep-equal';
import { z } from 'zod';

import { miniappAttachmentSchema } from '@/modules/miniapps/runtime.io';
import { miniapps } from '@/platform/native/miniapps';
import { MiniappContractError } from '@/types/miniapp/errors';
import { copyBoundedJson, type DeepReadonly, freezeJson } from '@/types/miniapp/json';
import { miniappThemeLocale } from '@/types/miniapp/locale';

const preferences = z
    .object({
        formatVersion: z.literal(1),
        generation: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
        paused: z.boolean(),
        pinned: z.boolean(),
        restore: z.boolean(),
        placement: z
            .object({
                x: z.number().int().min(-200000).max(200000),
                y: z.number().int().min(-200000).max(200000),
                width: z.number().int().min(240).max(4096),
                height: z.number().int().min(240).max(4096),
            })
            .strict()
            .nullable(),
    })
    .strict();
const timestamp = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const monitorRecord = z
    .object({
        formatVersion: z.literal(1),
        generation: timestamp,
        enabled: z.boolean(),
        lastSuccess: z
            .object({
                data: z.unknown(),
                fetchedAt: timestamp,
                sourceDate: z.string().max(256).nullable(),
            })
            .strict()
            .nullable(),
        lastAttempt: timestamp.nullable(),
        lastError: z
            .string()
            .regex(/^[A-Z_]{1,64}$/u)
            .nullable(),
        failures: z.number().int().min(0).max(32),
        alertActive: z.boolean(),
    })
    .strict();
const monitorStatus = z.object({ record: monitorRecord, running: z.boolean() }).strict();
const monitor = monitorStatus
    .extend({ intervalSeconds: z.number().int().min(60).max(86400) })
    .strict();
const summary = z
    .object({
        instance: miniappAttachmentSchema.shape.instance,
        preferences,
        running: z.boolean(),
        monitor: monitor.optional(),
        widgetSizes: z
            .array(z.enum(['square-small', 'square-medium']))
            .max(2)
            .optional(),
    })
    .strict();
const list = z
    .object({
        instances: z.array(summary).max(64),
        diagnostics: z
            .array(
                z.object({ packagePath: z.string().max(512), code: z.string().max(64) }).strict()
            )
            .max(64),
        truncated: z.boolean(),
    })
    .strict();
export type MiniappInstance = DeepReadonly<z.infer<typeof summary>>;
export type MiniappInstanceList = DeepReadonly<z.infer<typeof list>>;
export type MiniappInstancePreferences = z.infer<typeof preferences>;
function invalid(): never {
    throw new MiniappContractError('INVALID_SNAPSHOT');
}

export const miniappInstances = {
    async restoreWindows(theme: unknown): Promise<MiniappInstanceList> {
        const parsed = list.safeParse(
            await miniapps.restoreWindows(theme, miniappThemeLocale(theme))
        );
        if (!parsed.success || parsed.data.instances.length > 8) invalid();
        return freezeJson(parsed.data);
    },
    async list(appId: string): Promise<MiniappInstanceList> {
        const parsed = list.safeParse(await miniapps.listInstances(appId));
        if (
            !parsed.success ||
            parsed.data.instances.some((item) => item.instance.appId !== appId) ||
            new Set(parsed.data.instances.map((item) => item.instance.instanceId)).size !==
                parsed.data.instances.length
        )
            invalid();
        for (const item of parsed.data.instances)
            if (item.monitor?.record.lastSuccess)
                copyBoundedJson(item.monitor.record.lastSuccess.data, 'INVALID_SNAPSHOT');
        return freezeJson(parsed.data);
    },
    async setMonitor(current: MiniappInstance, enabled: boolean): Promise<MiniappInstance> {
        if (!current.monitor) throw new MiniappContractError('MONITOR_UNAVAILABLE');
        const result = monitorStatus.safeParse(
            await miniapps.setMonitor(
                current.instance.appId,
                current.instance.instanceId,
                current.monitor.record.generation,
                enabled
            )
        );
        if (
            !result.success ||
            result.data.record.enabled !== enabled ||
            (!enabled && result.data.running) ||
            !equal(result.data.record, {
                ...current.monitor.record,
                generation: current.monitor.record.generation + 1,
                enabled,
            })
        )
            invalid();
        return freezeJson({ ...current, monitor: { ...current.monitor, ...result.data } });
    },
    async update(
        current: MiniappInstance,
        changes: Partial<
            Pick<MiniappInstancePreferences, 'paused' | 'pinned' | 'restore' | 'placement'>
        >
    ) {
        const next = preferences.parse({
            ...current.preferences,
            ...changes,
            generation: current.preferences.generation + 1,
        });
        const { paused, pinned, restore, placement } = next;
        const result = preferences.safeParse(
            await miniapps.updateInstance({
                appId: current.instance.appId,
                instanceId: current.instance.instanceId,
                expectedGeneration: current.preferences.generation,
                paused,
                pinned,
                restore,
                placement,
            })
        );
        if (!result.success || !equal(result.data, next)) invalid();
        return freezeJson({
            ...current,
            preferences: result.data,
            running: paused ? false : current.running,
            ...(current.monitor
                ? {
                      monitor: {
                          ...current.monitor,
                          running: paused ? false : current.monitor.running,
                      },
                  }
                : {}),
        });
    },
    async savePlacement(current: MiniappInstance) {
        const result = preferences.safeParse(
            await miniapps.savePlacement(
                current.instance.appId,
                current.instance.instanceId,
                current.preferences.generation
            )
        );
        if (
            !result.success ||
            result.data.generation !== current.preferences.generation + 1 ||
            result.data.paused !== current.preferences.paused ||
            result.data.restore !== current.preferences.restore ||
            result.data.pinned !== current.preferences.pinned
        )
            invalid();
        return freezeJson({ ...current, preferences: result.data });
    },
    async resizeWidget(current: MiniappInstance, size: 'square-small' | 'square-medium') {
        if (
            current.instance.mode !== 'desktop_widget' ||
            !current.running ||
            !current.widgetSizes?.includes(size)
        )
            throw new MiniappContractError('MODE_UNSUPPORTED');
        const result = preferences.safeParse(
            await miniapps.resizeWidget(current.instance.appId, current.instance.instanceId, size)
        );
        const pixels = size === 'square-small' ? 240 : 320;
        if (
            !result.success ||
            !result.data.placement ||
            result.data.placement.width !== pixels ||
            result.data.placement.height !== pixels
        )
            invalid();
        return freezeJson({ ...current, preferences: result.data });
    },
    async open(current: MiniappInstance, theme: unknown) {
        const result = miniappAttachmentSchema.shape.instance.safeParse(
            await miniapps.reopenWindow(
                current.instance.appId,
                current.instance.instanceId,
                theme,
                miniappThemeLocale(theme)
            )
        );
        if (!result.success || !equal(result.data, current.instance)) invalid();
        return freezeJson({ ...current, running: true });
    },
};
