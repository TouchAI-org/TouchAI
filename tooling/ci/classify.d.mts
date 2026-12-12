export type ClassificationContext = {
    eventName: string;
    repo: { owner: string; repo: string };
    issue: { number: number | undefined };
    payload: Record<string, unknown>;
};

export type ClassificationGithub = {
    rest: {
        // The classifier reads only immutable SHA comparisons: `pulls.listFiles` lists
        // whatever the branch looks like when it is read, which is the drift this type
        // exists to prevent.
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
    core: {
        setOutput: (name: string, value: string) => void;
        warning?: (message: string) => void;
    };
};

export function runClassification(options: RunClassificationOptions): Promise<void>;

export const patterns: Record<string, RegExp[] | RegExp>;
