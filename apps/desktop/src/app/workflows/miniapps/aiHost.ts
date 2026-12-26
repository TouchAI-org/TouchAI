// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { z } from 'zod';

import type { AgentApi, TaskModelSummary } from '@/app/api/agent/contracts';
import { AppEvent, eventService } from '@/app/workflows/windows/events';
import { t } from '@/i18n';
import { log } from '@/platform/diagnostics/index';
import { miniapps } from '@/platform/native/miniapps';

const jobSchema = z
    .object({
        id: z.string().uuid(),
        appName: z.string().min(1).max(160),
        prompt: z.string().min(1).max(8192),
    })
    .strict();

/** The main renderer owns tasks; native retains authority and cross-window admission. */
export async function startMiniappAiHost(input: {
    getModel(): Promise<TaskModelSummary>;
    tasks: Pick<AgentApi, 'startBackgroundTask' | 'cancelTask'>;
}): Promise<() => void> {
    let disposed = false;
    let working = false;
    let dirty = false;
    let current: AbortController | undefined;
    const execute = async (job: z.infer<typeof jobSchema>) => {
        const controller = new AbortController();
        current = controller;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let taskId: string | undefined;
        const cancelTask = () => {
            if (taskId) input.tasks.cancelTask(taskId);
        };
        controller.signal.addEventListener('abort', cancelTask, { once: true });
        const deadline = setTimeout(() => controller.abort(), 180000);
        const check = async (): Promise<boolean> => {
            if (disposed || controller.signal.aborted) return false;
            try {
                if (!(await miniapps.aiActive(job.id))) {
                    controller.abort();
                    return false;
                }
                return !disposed && !controller.signal.aborted;
            } catch {
                controller.abort();
                return false;
            }
        };
        const heartbeat = async () => {
            if (await check())
                timer = setTimeout(() => {
                    void heartbeat();
                }, 1000);
        };
        void heartbeat();
        let result: Parameters<typeof miniapps.completeAi>[1] = { kind: 'failed' };
        try {
            const model = await input.getModel();
            if (!(await check())) {
                result = { kind: 'cancelled' };
                return;
            }
            const approved = await miniapps.confirmAi(
                `${t('miniapp.ai.review')}\n\n${model.providerName} · ${model.modelName}\n\n${job.prompt}`,
                `TouchAI · ${job.appName}`,
                t('miniapp.ai.approve'),
                t('miniapp.launch.cancel')
            );
            if (!approved) {
                result = { kind: 'denied' };
                return;
            }
            if (!(await check())) {
                result = { kind: 'cancelled' };
                return;
            }
            await miniapps.approveAi(job.id);
            if (disposed || controller.signal.aborted) {
                result = { kind: 'cancelled' };
                return;
            }
            const task = await input.tasks.startBackgroundTask({
                prompt: job.prompt,
                modelId: model.modelId,
                providerId: model.providerId,
                executionMode: 'background',
                signal: controller.signal,
            });
            taskId = task.taskId;
            if (controller.signal.aborted) cancelTask();
            const completed = await task.completion;
            if (await check()) result = { kind: 'answer', text: completed.response };
            else result = { kind: 'cancelled' };
        } catch {
            result = { kind: controller.signal.aborted ? 'cancelled' : 'failed' };
        } finally {
            controller.signal.removeEventListener('abort', cancelTask);
            controller.abort();
            clearTimeout(deadline);
            clearTimeout(timer);
            if (current === controller) current = undefined;
            try {
                await miniapps.completeAi(job.id, result);
            } catch {
                if (!disposed) log.warn('[Miniapp] AI request delivery unavailable');
            }
        }
    };
    const drain = async () => {
        dirty = true;
        if (working || disposed) return;
        working = true;
        try {
            while (dirty && !disposed) {
                dirty = false;
                const raw = await miniapps.claimAi();
                if (raw === null) continue;
                const job = jobSchema.parse(raw);
                if (disposed) {
                    await miniapps.completeAi(job.id, { kind: 'cancelled' });
                    break;
                }
                await execute(job);
                dirty = true;
            }
        } catch {
            if (!disposed) log.warn('[Miniapp] AI request host unavailable');
        } finally {
            working = false;
        }
    };
    const unlisten = await eventService.on(AppEvent.MINIAPP_AI_REQUESTED, () => {
        void drain();
    });
    const stop = () => {
        if (disposed) return;
        disposed = true;
        current?.abort();
        unlisten();
        window.removeEventListener('pagehide', unload);
    };
    const unload = () => {
        stop();
    };
    window.addEventListener('pagehide', unload, { once: true });
    void drain();
    return stop;
}
