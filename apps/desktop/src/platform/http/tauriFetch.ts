// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import { fetch as tauriFetch } from '@tauri-apps/plugin-http';

import { combineAbortSignals } from '@/utils/abort';

/**
 * 包装 ReadableStream，把上游 body 的读取交给下游 pull 驱动。
 *
 * 该包装持有一个 reader，并在 cancel 时调用 reader.cancel：
 * Tauri HTTP 插件的 body 一旦被 getReader() 锁定，直接调用 body.cancel()
 * 会被拒绝，上游请求也就无法真正停止。这里改为取消真正的 reader。
 *
 * 采用 pull 驱动而不是递归读取，避免下游读得慢时把整个响应
 * 一次性预取进无界缓冲，下游的 desiredSize 就是背压。
 *
 * Tauri HTTP 插件的 fetch_cancel_body 在资源已释放后再次调用会抛出
 * "The resource id xxx is invalid" 错误，这里吞掉重复 cancel 的异常。
 */
function wrapBodyStream(
    body: ReadableStream<Uint8Array>,
    dispose: () => void
): ReadableStream<Uint8Array> {
    const reader = body.getReader();
    let settled = false;

    const releaseReader = (): void => {
        dispose();
        try {
            reader.releaseLock();
        } catch {
            // The reader may have been released already; nothing left to do.
        }
    };

    return new ReadableStream<Uint8Array>({
        async pull(controller) {
            let result: ReadableStreamReadResult<Uint8Array>;
            try {
                result = await reader.read();
            } catch (error) {
                if (settled) {
                    return;
                }
                settled = true;
                releaseReader();
                controller.error(error);
                return;
            }

            if (settled) {
                return;
            }

            if (result.done) {
                settled = true;
                releaseReader();
                controller.close();
                return;
            }

            controller.enqueue(result.value);
        },
        cancel(reason) {
            if (settled) {
                return;
            }
            settled = true;
            return reader
                .cancel(reason)
                .catch(() => {
                    // 忽略重复 cancel 导致的 resource id invalid 错误
                })
                .finally(() => {
                    releaseReader();
                });
        },
    });
}

export function createTauriFetch(userAgent?: string): typeof fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url =
            typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        // AI SDK appends its own identity after provider headers. Overwrite the final header
        // at the transport boundary so model traffic reports the desktop app instead.
        let requestInit = init;
        if (userAgent) {
            const headers = new Headers(init?.headers);
            headers.set('user-agent', userAgent);
            requestInit = { ...init, headers };
        }
        // The plugin retains its abort listeners; isolate them from the task's lifetime.
        const cancellation = combineAbortSignals([requestInit?.signal ?? undefined]);
        try {
            const response = await tauriFetch(url, {
                ...requestInit,
                signal: cancellation.signal,
            });
            // Abort may arrive after the native send finishes but before the plugin
            // attaches its body listener. Release that late response before returning.
            if (cancellation.signal.aborted) {
                await response.body?.cancel(cancellation.signal.reason);
                cancellation.signal.throwIfAborted();
            }
            if (!response.body) {
                cancellation.dispose();
                return response;
            }

            const wrappedBody = wrapBodyStream(response.body, cancellation.dispose);
            return new Response(wrappedBody, {
                status: response.status,
                statusText: response.statusText,
                headers: response.headers,
            });
        } catch (error) {
            cancellation.dispose();
            throw error;
        }
    }) as typeof fetch;
}
