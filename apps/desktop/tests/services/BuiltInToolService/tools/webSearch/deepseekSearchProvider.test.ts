import { createWebSearchToolsFixture, saveWebSearchSettings } from '@tests/utils/webSearchTools';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { execute: executeWebSearchTool } = createWebSearchToolsFixture();
import { parseSearchSettingsConfig } from '@/modules/tools/builtin/web-search/configuration';
import type { WebSearchRequest } from '@/modules/tools/builtin/web-search/helper';
import {
    buildDeepSeekQuery,
    buildDeepSeekToolsUrl,
    createDeepSeekSearchAdapter,
    createRequestScheduler,
    DEEPSEEK_QUERY_MAX_CHARS,
    deepSeekRetryDelayMs,
    describeDeepSeekFailure,
    isRetryableDeepSeekError,
    rankDeepSeekResults,
    runWithDeepSeekRetry,
    toDeepSeekResult,
} from '@/modules/tools/builtin/web-search/providers/deepseek';
import { WebSearchHttpError } from '@/modules/tools/builtin/web-search/providers/types';

const { tauriFetchMock } = vi.hoisted(() => ({
    tauriFetchMock: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: tauriFetchMock }));

afterEach(() => vi.useRealTimers());

function createExecutionContext(): Parameters<typeof executeWebSearchTool>[2] {
    return {
        signal: new AbortController().signal,
        callId: 'deepseek-web-search-call',
        iteration: 1,
    };
}

function jsonResponse(payload: unknown, status = 200, headers: Record<string, string> = {}) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
    });
}

function baseRequest(overrides: Partial<WebSearchRequest> = {}): WebSearchRequest {
    return {
        query: 'DeepSeek V4 发布',
        provider: 'deepseek',
        intent: 'general',
        language: 'any',
        mode: 'balanced',
        domains: [],
        excludeDomains: [],
        maxResults: 6,
        timeoutMs: 15_000,
        ...overrides,
    };
}

function deepseekSettings(provider: Record<string, unknown>): string {
    return JSON.stringify({
        defaultProvider: 'deepseek',
        providers: { deepseek: { enabled: true, ...provider } },
    });
}

function requestBody(callIndex = 0): Record<string, unknown> {
    return JSON.parse(String(tauriFetchMock.mock.calls[callIndex]?.[1]?.body));
}

function requestHeaders(callIndex = 0): Record<string, string> {
    return tauriFetchMock.mock.calls[callIndex]?.[1]?.headers as Record<string, string>;
}

describe('user searches the web with DeepSeek', () => {
    it('user sees domains mapped to site: operators and recency to after:', () => {
        const query = buildDeepSeekQuery(
            baseRequest({
                domains: ['github.com', 'huggingface.co'],
                recencyDays: 30,
            })
        );

        expect(query).toContain('site:github.com OR site:huggingface.co');
        expect(query).toMatch(/after:\d{4}-\d{2}-\d{2}/);
        expect(query.startsWith('DeepSeek V4 发布')).toBe(true);
    });

    it('user gets an actionable error instead of silently losing filters beyond the API query limit', () => {
        const longQuery = 'a'.repeat(DEEPSEEK_QUERY_MAX_CHARS - 8);
        expect(() =>
            buildDeepSeekQuery(baseRequest({ query: longQuery, domains: ['github.com'] }))
        ).toThrow(/128.*shorten|128.*Shorten/);
    });

    it('user sees the query untouched when no operator applies', () => {
        expect(buildDeepSeekQuery(baseRequest())).toBe('DeepSeek V4 发布');
    });

    it('user keeps more than eight site filters when they fit the API query limit', () => {
        const query = buildDeepSeekQuery(
            baseRequest({
                query: 'q',
                domains: Array.from({ length: 9 }, (_, index) => `${index}.co`),
            })
        );

        expect(query.match(/site:/g)).toHaveLength(9);
    });

    it('user keeps excluded sites in the DeepSeek query', () => {
        expect(buildDeepSeekQuery(baseRequest({ excludeDomains: ['example.com'] }))).toContain(
            '-site:example.com'
        );
    });
});

describe('user sees search results mapped from the provider response', () => {
    it('user sees the model-facing summary preferred over the UI snippet', () => {
        const result = toDeepSeekResult({
            title: 'DeepSeek V4 model released',
            url: 'https://example.com/deepseek-v4',
            snippet: 'Short UI text',
            summary: 'Long model-facing summary',
            rerank_score: 2.4,
            authority: 3,
            site_name: 'Example News',
            site_icon: 'https://example.com/favicon.ico',
            date: '2026-06-01T00:00:00+00:00',
            content: '# Body',
        });

        expect(result).toMatchObject({
            title: 'DeepSeek V4 model released',
            snippet: 'Long model-facing summary',
            source: 'Example News',
            score: 2.4,
            authority: 3,
            publishedAt: '2026-06-01T00:00:00+00:00',
            favicon: 'https://example.com/favicon.ico',
            content: '# Body',
        });
    });

    it('user sees unknown authority and missing optional fields normalized', () => {
        const result = toDeepSeekResult({
            title: 'DeepSeek result',
            url: 'https://example.com/post',
            snippet: 'Fallback snippet',
            authority: -1,
            date: null,
        });

        expect(result).toMatchObject({
            snippet: 'Fallback snippet',
            source: 'example.com',
            authority: undefined,
            publishedAt: undefined,
            score: undefined,
        });
    });

    it('user sees malformed entries dropped', () => {
        expect(toDeepSeekResult({ title: 'no url' })).toBeNull();
        expect(toDeepSeekResult({ url: 'https://example.com' })).toBeNull();
        expect(toDeepSeekResult(null)).toBeNull();
    });
});

describe('user sees search results ranked', () => {
    const high = { title: 'a', url: 'https://a.example', source: 'a', score: 2, authority: 3 };
    const low = { title: 'b', url: 'https://b.example', source: 'b', score: 0.4, authority: 1 };

    it('user keeps every valid result when authority ranking is disabled', () => {
        expect(rankDeepSeekResults([high, low], false)).toEqual([high, low]);
    });

    it('user sees authoritative sources converge only when enough of them survive', () => {
        const weak = { title: 'c', url: 'https://c.example', source: 'c', score: 2, authority: 1 };
        const authoritative = [
            high,
            { ...high, title: 'd', url: 'https://d.example' },
            { ...high, title: 'e', url: 'https://e.example' },
        ];

        // 「优先官方来源」是排序语义：高权威在前，低权威保留，
        // 而不是把低权威结果整个丢掉（中文长尾站点 authority 普遍 < 3）。
        const ranked = rankDeepSeekResults([weak, ...authoritative], true);
        expect(ranked).toHaveLength(4);
        expect(ranked[ranked.length - 1]?.title).toBe('c');

        // 高权威结果不够时保持原顺序
        expect(rankDeepSeekResults([high, weak], true)).toEqual([high, weak]);
        // 关闭时不重排
        expect(rankDeepSeekResults([weak, ...authoritative], false)).toEqual([
            weak,
            ...authoritative,
        ]);

        // 全部低于挡位时回退到未过滤集合，避免静默「0 条结果」
        const lowScores = [
            { ...high, title: 'l1', score: 0.4 },
            { ...high, title: 'l2', score: 0.2 },
        ];
        expect(rankDeepSeekResults(lowScores, false)).toHaveLength(2);
    });
});

describe('user sees documented endpoint forms accepted', () => {
    it('user sees both documented endpoint forms accepted', () => {
        // 官方同时接受 `/` 与 `/v1` 结尾，两者都不能拼成 `/v1/v1/...`。
        expect(buildDeepSeekToolsUrl('https://api.deepseek.com/v1')).toBe(
            'https://api.deepseek.com/v1/tools/search'
        );
        expect(buildDeepSeekToolsUrl('https://api.deepseek.com/')).toBe(
            'https://api.deepseek.com/v1/tools/search'
        );
        expect(buildDeepSeekToolsUrl('')).toBe('https://api.deepseek.com/v1/tools/search');
        expect(buildDeepSeekToolsUrl('https://relay.example.com/v1')).toBe(
            'https://relay.example.com/v1/tools/search'
        );
    });
});

describe('user sees throttled and retried searches', () => {
    it.each(['', 'https://api.deepseek.com', 'https://api.deepseek.com/v1'])(
        'user starts three official searches within 40 ms at a conservative rate while responses are pending (%s)',
        async (endpoint) => {
            vi.useFakeTimers();
            vi.setSystemTime(0);
            const adapter = createDeepSeekSearchAdapter();
            const starts: number[] = [];
            const release: Array<() => void> = [];
            const settings = parseSearchSettingsConfig(
                deepseekSettings({ apiKey: 'fixture-key', endpoint })
            );
            const pending = ['first', 'second', 'third'].map((query) =>
                adapter.search({
                    request: baseRequest({ query }),
                    settings,
                    signal: new AbortController().signal,
                    fetchText: vi.fn(),
                    fetchJson: async () => {
                        starts.push(Date.now());
                        return new Promise((resolve) => {
                            release.push(() =>
                                resolve({
                                    results: [
                                        { title: query, url: `https://example.com/${query}` },
                                    ],
                                })
                            );
                        });
                    },
                })
            );
            try {
                await vi.advanceTimersByTimeAsync(19);
                expect([...starts]).toEqual([0]);
                await vi.advanceTimersByTimeAsync(1);
                expect([...starts]).toEqual([0, 20]);
                await vi.advanceTimersByTimeAsync(20);
                expect([...starts]).toEqual([0, 20, 40]);
            } finally {
                await vi.runAllTimersAsync();
                for (const complete of release) complete();
                const results = await Promise.all(pending);
                expect(results.map((result) => result[0]?.title)).toEqual([
                    'first',
                    'second',
                    'third',
                ]);
            }
        }
    );

    it.each(['https://relay.example.com/v1', 'https://api.deepseek.com.relay.example/v1'])(
        'user keeps conservative search spacing when a relay has an unknown allowance (%s)',
        async (endpoint) => {
            vi.useFakeTimers();
            vi.setSystemTime(0);
            const adapter = createDeepSeekSearchAdapter();
            const starts: number[] = [];
            const settings = parseSearchSettingsConfig(
                deepseekSettings({ apiKey: 'fixture-key', endpoint })
            );
            const pending = ['first', 'second', 'third'].map((query) =>
                adapter.search({
                    request: baseRequest({ query }),
                    settings,
                    signal: new AbortController().signal,
                    fetchText: vi.fn(),
                    fetchJson: async () => {
                        starts.push(Date.now());
                        return { results: [{ title: query, url: `https://example.com/${query}` }] };
                    },
                })
            );
            try {
                await vi.advanceTimersByTimeAsync(249);
                expect(starts).toEqual([0]);
                await vi.advanceTimersByTimeAsync(250);
                expect(starts).toEqual([0, 250]);
                await vi.advanceTimersByTimeAsync(1);
                expect(starts).toEqual([0, 250, 500]);
            } finally {
                await vi.runAllTimersAsync();
                const results = await Promise.all(pending);
                expect(results.map((result) => result[0]?.title)).toEqual([
                    'first',
                    'second',
                    'third',
                ]);
            }
        }
    );

    it('user retries an official search only after the next dispatch slot when the server requests an immediate retry', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        const adapter = createDeepSeekSearchAdapter();
        const starts: number[] = [];
        const pending = adapter.search({
            request: baseRequest(),
            settings: parseSearchSettingsConfig(deepseekSettings({ apiKey: 'fixture-key' })),
            signal: new AbortController().signal,
            fetchText: vi.fn(),
            fetchJson: async () => {
                starts.push(Date.now());
                if (starts.length === 1)
                    throw new WebSearchHttpError(429, 'Too Many Requests', { retryAfterMs: 0 });
                return { results: [{ title: 'Recovered', url: 'https://example.com/recovered' }] };
            },
        });
        try {
            await vi.advanceTimersByTimeAsync(19);
            expect([...starts]).toEqual([0]);
            await vi.advanceTimersByTimeAsync(1);
            expect([...starts]).toEqual([0, 20]);
        } finally {
            await vi.runAllTimersAsync();
            expect((await pending)[0]?.title).toBe('Recovered');
        }
    });

    it('user cancels a queued official search and later searches still receive their own results', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        const adapter = createDeepSeekSearchAdapter();
        const sent: string[] = [];
        const starts: number[] = [];
        const controller = new AbortController();
        const settings = parseSearchSettingsConfig(deepseekSettings({ apiKey: 'fixture-key' }));
        const search = (query: string, signal = new AbortController().signal) =>
            adapter.search({
                request: baseRequest({ query }),
                settings,
                signal,
                fetchText: vi.fn(),
                fetchJson: async () => {
                    sent.push(query);
                    starts.push(Date.now());
                    return { results: [{ title: query, url: `https://example.com/${query}` }] };
                },
            });
        const first = search('first');
        const reason = new Error('cancel queued search');
        const cancelled = search('cancelled', controller.signal).catch((error: unknown) => error);
        const last = search('last');
        try {
            await vi.advanceTimersByTimeAsync(0);
            controller.abort(reason);
            await expect(cancelled).resolves.toBe(reason);
            await vi.advanceTimersByTimeAsync(20);
            expect([...sent]).toEqual(['first', 'last']);
            expect([...starts]).toEqual([0, 20]);
        } finally {
            await vi.runAllTimersAsync();
            expect((await first)[0]?.title).toBe('first');
            expect((await last)[0]?.title).toBe('last');
        }
    });

    it('user starts queued searches with the minimum interval preserved when unrelated host work delays dispatch', async () => {
        let now = 0;
        const starts: number[] = [];
        const scheduler = createRequestScheduler({
            minIntervalMs: 250,
            now: () => now,
            sleep: async (ms) => {
                now += ms;
            },
        });
        const first = scheduler.run(async () => {
            starts.push(now);
            return 'first';
        });
        queueMicrotask(() => {
            now = 1000;
        });
        const second = scheduler.run(async () => {
            starts.push(now);
            return 'second';
        });

        await expect(Promise.all([first, second])).resolves.toEqual(['first', 'second']);
        expect(starts).toHaveLength(2);
        expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(250);
    });

    it('user receives a later search after the start interval while an earlier response is pending', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        const scheduler = createRequestScheduler({ minIntervalMs: 250 });
        const starts: number[] = [];
        let release!: (value: string) => void;
        const first = scheduler.run(() => {
            starts.push(Date.now());
            return new Promise<string>((resolve) => {
                release = resolve;
            });
        });
        let nextResult: string | undefined;
        const second = scheduler
            .run(async () => {
                starts.push(Date.now());
                return 'second';
            })
            .then((value) => {
                nextResult = value;
            });
        try {
            await vi.advanceTimersByTimeAsync(249);
            expect(starts).toEqual([0]);
            await vi.advanceTimersByTimeAsync(1);
            expect(starts).toEqual([0, 250]);
            expect(nextResult).toBe('second');
        } finally {
            release('first');
            await vi.runAllTimersAsync();
            expect(await first).toBe('first');
            await second;
        }
    });

    it('user cancels a queued search without waiting for an earlier response or sending it later', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        const scheduler = createRequestScheduler({ minIntervalMs: 250 });
        let release!: () => void;
        const first = scheduler.run(
            () =>
                new Promise<void>((resolve) => {
                    release = resolve;
                })
        );
        const controller = new AbortController();
        let sent = false;
        let cancelled: unknown;
        const queued = scheduler
            .run(async () => {
                sent = true;
            }, controller.signal)
            .catch((error: unknown) => {
                cancelled = error;
            });
        try {
            await vi.advanceTimersByTimeAsync(0);
            controller.abort(new Error('stop queued search'));
            await vi.advanceTimersByTimeAsync(0);
            expect(cancelled).toEqual(new Error('stop queued search'));
            const next = scheduler.run(async () => 'available');
            await vi.advanceTimersByTimeAsync(250);
            expect(await next).toBe('available');
        } finally {
            release();
            await vi.runAllTimersAsync();
            await Promise.all([first, queued]);
            expect(sent).toBe(false);
        }
    });

    it('user cancels retry backoff immediately and no retry is sent', async () => {
        vi.useFakeTimers();
        const controller = new AbortController();
        let attempts = 0;
        let cancelled: unknown;
        const pending = runWithDeepSeekRetry(
            async () => {
                attempts += 1;
                throw new WebSearchHttpError(429, 'Too Many Requests', { retryAfterMs: 5000 });
            },
            { signal: controller.signal }
        ).catch((error: unknown) => {
            cancelled = error;
        });
        await vi.advanceTimersByTimeAsync(0);
        controller.abort(new Error('stop retry'));
        await vi.advanceTimersByTimeAsync(0);
        try {
            expect(cancelled).toEqual(new Error('stop retry'));
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            await vi.runAllTimersAsync();
            await pending;
            expect(attempts).toBe(1);
        }
    });

    it('user sees queued requests spaced by the configured interval', async () => {
        let now = 0;
        const sleeps: number[] = [];
        const scheduler = createRequestScheduler({
            minIntervalMs: 250,
            now: () => now,
            sleep: async (ms) => {
                sleeps.push(ms);
                now += ms;
            },
        });

        await expect(
            Promise.all([
                scheduler.run(async () => 'a'),
                scheduler.run(async () => 'b'),
                scheduler.run(async () => 'c'),
            ])
        ).resolves.toEqual(['a', 'b', 'c']);
        expect(sleeps).toEqual([250, 250]);
    });

    it('user sees the queue stay alive after a failed request', async () => {
        const scheduler = createRequestScheduler({
            minIntervalMs: 0,
            now: () => 0,
            sleep: async () => undefined,
        });

        await expect(scheduler.run(async () => Promise.reject(new Error('boom')))).rejects.toThrow(
            'boom'
        );
        await expect(scheduler.run(async () => 'ok')).resolves.toBe('ok');
    });

    it('user sees retryable statuses classified per the official error table', () => {
        expect(isRetryableDeepSeekError(new WebSearchHttpError(408, 'Request Timeout'))).toBe(true);
        expect(isRetryableDeepSeekError(new WebSearchHttpError(429, 'Too Many Requests'))).toBe(
            true
        );
        expect(isRetryableDeepSeekError(new WebSearchHttpError(504, 'Gateway Timeout'))).toBe(true);
        expect(isRetryableDeepSeekError(new WebSearchHttpError(402, 'Payment Required'))).toBe(
            false
        );
        expect(isRetryableDeepSeekError(new WebSearchHttpError(404, 'Not Found'))).toBe(false);
        expect(isRetryableDeepSeekError(new Error('HTTP 500'))).toBe(false);
    });

    it('user sees Retry-After honored and exponential backoff otherwise', () => {
        expect(
            deepSeekRetryDelayMs(
                0,
                new WebSearchHttpError(429, 'Too Many Requests', { retryAfterMs: 1200 }),
                () => 0
            )
        ).toBe(1200);
        expect(deepSeekRetryDelayMs(0, new WebSearchHttpError(500, 'Server Error'), () => 0)).toBe(
            500
        );
        expect(deepSeekRetryDelayMs(1, new WebSearchHttpError(500, 'Server Error'), () => 0)).toBe(
            1000
        );
    });

    it('user sees retryable failures retried and deterministic ones stopped', async () => {
        const sleep = vi.fn(async () => undefined);
        let attempts = 0;

        await expect(
            runWithDeepSeekRetry(
                async () => {
                    attempts += 1;
                    if (attempts < 3) {
                        throw new WebSearchHttpError(429, 'Too Many Requests');
                    }
                    return 'ok';
                },
                { sleep, random: () => 0 }
            )
        ).resolves.toBe('ok');
        expect(attempts).toBe(3);
        expect(sleep).toHaveBeenCalledTimes(2);

        let hardAttempts = 0;
        await expect(
            runWithDeepSeekRetry(
                async () => {
                    hardAttempts += 1;
                    throw new WebSearchHttpError(402, 'Payment Required');
                },
                { sleep, random: () => 0 }
            )
        ).rejects.toThrow('HTTP 402');
        expect(hardAttempts).toBe(1);
    });
});

describe('user gets search results from the DeepSeek provider', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        saveWebSearchSettings(null);
    });

    it('user sees the documented endpoint called with an inline key', async () => {
        saveWebSearchSettings(
            deepseekSettings({ apiKey: 'inline-key', endpoint: 'https://api.deepseek.com' })
        );
        tauriFetchMock.mockResolvedValueOnce(
            jsonResponse({
                results: [
                    {
                        title: 'DeepSeek V4 model released',
                        url: 'https://example.com/deepseek-v4',
                        summary: 'Model-facing summary',
                        snippet: 'UI snippet',
                        rerank_score: 2.4,
                        authority: 3,
                        site_name: 'Example News',
                    },
                ],
            })
        );

        const result = await executeWebSearchTool(
            { query: 'DeepSeek V4 发布' },
            {},
            createExecutionContext()
        );

        expect(result.isError).toBe(false);
        expect(String(tauriFetchMock.mock.calls[0]?.[0])).toBe(
            'https://api.deepseek.com/v1/tools/search'
        );
        expect(requestHeaders().Authorization).toBe('Bearer inline-key');
        expect(requestBody()).toMatchObject({
            query: 'DeepSeek V4 发布',
            count: 50,
            need_content: false,
        });
        expect(result.result).toContain('Source: Example News');
        expect(result.result).toContain('Snippet: Model-facing summary');
        expect(result.result).toContain('Score: 2.4, Authority: 3');
        // 语义后缀展示的是搜索引擎，而不是命中的站点。
        expect(result.conversationSemantic).toEqual({
            action: 'search',
            target: 'DeepSeek V4 发布 (DeepSeek)',
        });
    });

    it('user sees the provider kept in the semantic target when a search fails', async () => {
        saveWebSearchSettings(
            deepseekSettings({ apiKey: 'inline-key', endpoint: 'https://api.deepseek.com' })
        );
        tauriFetchMock.mockResolvedValueOnce(jsonResponse({ error: 'boom' }, 402));

        const result = await executeWebSearchTool(
            { query: 'DeepSeek 最新进展' },
            {},
            createExecutionContext()
        );

        expect(result.isError).toBe(true);
        expect(result.conversationSemantic).toEqual({
            action: 'search',
            target: 'DeepSeek 最新进展 (DeepSeek)',
        });
    });

    it('user sees another provider used when no DeepSeek key is configured', async () => {
        saveWebSearchSettings(deepseekSettings({}));
        tauriFetchMock.mockResolvedValueOnce(jsonResponse({ results: [] }));

        const result = await executeWebSearchTool(
            { query: 'DeepSeek 最新进展' },
            {},
            createExecutionContext()
        );

        expect(result.isError).toBe(false);
        expect(String(tauriFetchMock.mock.calls[0]?.[0])).toBe(
            'https://api.anysearch.com/v1/search'
        );
    });

    it('user does not see a duplicated version prefix for /v1 endpoints', async () => {
        saveWebSearchSettings(
            deepseekSettings({ apiKey: 'relay-key', endpoint: 'https://relay.example.com/v1' })
        );
        tauriFetchMock.mockResolvedValueOnce(jsonResponse({ results: [] }));

        await executeWebSearchTool({ query: 'relay search' }, {}, createExecutionContext());

        expect(String(tauriFetchMock.mock.calls[0]?.[0])).toBe(
            'https://relay.example.com/v1/tools/search'
        );
    });

    it('user sees inline page content requested only when asked', async () => {
        saveWebSearchSettings(
            deepseekSettings({ apiKey: 'inline-key', endpoint: 'https://api.deepseek.com' })
        );
        tauriFetchMock.mockResolvedValueOnce(
            jsonResponse({
                results: [
                    {
                        title: 'DeepSeek V4',
                        url: 'https://example.com/v4',
                        content: '# DeepSeek V4\n\nBody',
                    },
                ],
            })
        );

        const result = await executeWebSearchTool(
            { query: 'DeepSeek V4', includeContent: true },
            {},
            createExecutionContext()
        );

        expect(requestBody().need_content).toBe(true);
        expect(result.result).toContain('Content: # DeepSeek V4');
    });

    it('user sees domain and recency hints passed through query operators', async () => {
        saveWebSearchSettings(
            deepseekSettings({ apiKey: 'inline-key', endpoint: 'https://api.deepseek.com' })
        );
        tauriFetchMock.mockResolvedValueOnce(jsonResponse({ results: [] }));

        await executeWebSearchTool(
            {
                query: 'OpenClaw 发布',
                domains: ['github.com', 'huggingface.co'],
                recencyDays: 30,
            },
            {},
            createExecutionContext()
        );

        expect(String(requestBody().query)).toContain('site:github.com OR site:huggingface.co');
        expect(String(requestBody().query)).toMatch(/after:\d{4}-\d{2}-\d{2}/);
    });

    it('user reads deterministic API failures as actionable messages', () => {
        expect(
            describeDeepSeekFailure(new WebSearchHttpError(402, 'Payment Required')).message
        ).toBe('DeepSeek account has insufficient balance. (HTTP 402 Payment Required)');
        expect(
            describeDeepSeekFailure(new WebSearchHttpError(401, 'Unauthorized')).message
        ).toContain('API key is missing or invalid');
        // 未收录的状态码与普通错误保持原样。
        expect(describeDeepSeekFailure(new WebSearchHttpError(418, "I'm a teapot")).message).toBe(
            "HTTP 418 I'm a teapot"
        );
    });

    it('user sees rate-limited requests retried before succeeding', async () => {
        saveWebSearchSettings(
            deepseekSettings({ apiKey: 'inline-key', endpoint: 'https://api.deepseek.com' })
        );
        tauriFetchMock
            .mockResolvedValueOnce(
                jsonResponse({ error: { message: 'qps exceeded' } }, 429, { 'retry-after': '0' })
            )
            .mockResolvedValueOnce(
                jsonResponse({
                    results: [{ title: 'Recovered', url: 'https://example.com/ok' }],
                })
            );

        const result = await executeWebSearchTool(
            { query: 'rate limited query' },
            {},
            createExecutionContext()
        );

        expect(result.isError).toBe(false);
        expect(tauriFetchMock).toHaveBeenCalledTimes(2);
        expect(result.result).toContain('Recovered');
    });

    it('user sees billing failures surfaced without retrying', async () => {
        saveWebSearchSettings(
            deepseekSettings({ apiKey: 'inline-key', endpoint: 'https://api.deepseek.com' })
        );
        tauriFetchMock.mockResolvedValueOnce(
            jsonResponse({ error: { message: 'insufficient balance' } }, 402)
        );

        const result = await executeWebSearchTool(
            { query: 'anything' },
            {},
            createExecutionContext()
        );

        expect(result.isError).toBe(true);
        expect(result.status).toBe('error');
        expect(result.errorMessage).toContain('insufficient balance');
        expect(tauriFetchMock).toHaveBeenCalledTimes(1);
    });
});
