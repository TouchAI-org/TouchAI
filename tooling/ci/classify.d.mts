export type ClassificationContext = {
    eventName: string;
    repo: { owner: string; repo: string };
    issue: { number: number | undefined };
    payload: Record<string, any>;
};

export type ClassificationGithub = {
    paginate: (method: unknown, params: Record<string, unknown>) => Promise<unknown[]>;
    rest: {
        pulls: { listFiles: unknown };
        repos: { compareCommits: (params: Record<string, unknown>) => Promise<{ data?: any }> };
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
