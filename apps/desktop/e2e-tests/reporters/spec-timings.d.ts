export type SpecTimingsReporterOptions = {
    outputFile?: string;
    shard?: string;
    writeStream?: NodeJS.WritableStream;
    [key: string]: unknown;
};

export default class SpecTimingsReporter {
    constructor(options?: SpecTimingsReporterOptions);
    emit(event: string, payload?: unknown): boolean;
    record(test: unknown, outcome: string): void;
    onRunnerStart(runner: unknown): void;
    onRunnerEnd(): void;
    onTestPass(test: unknown): void;
    onTestFail(test: unknown): void;
    onTestSkip(test: unknown): void;
}
