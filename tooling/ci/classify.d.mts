export type ClassificationContext = {
    eventName: string;
    repo: { owner: string; repo: string };
    issue: { number: number | undefined };
    payload: Record<string, unknown>;
};

export type ClassificationGithub = {
    paginate: (method: unknown, params: Record<string, unknown>) => Promise<unknown[]>;
    rest: {
        pulls: {
            listFiles: unknown;
            get: (
                params: Record<string, unknown>
            ) => Promise<{ data?: { head?: { sha?: string } } }>;
        };
        repos: {
            compareCommits: (
                params: Record<string, unknown>
            ) => Promise<{ data?: { files?: unknown[] } }>;
        };
    };
};

export type RunClassificationOptions = {
    domains: string[];
    events?: string[];
    context: ClassificationContext;
    github: ClassificationGithub;
    core: { setOutput: (name: string, value: string) => void };
};

export function runClassification(options: RunClassificationOptions): Promise<void>;

export const patterns: Record<string, RegExp[] | RegExp>;
