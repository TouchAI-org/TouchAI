export type ShardPlanShard = {
    shared: string[];
    isolated: string[];
};

export type ShardPlan = {
    shardCount: number;
    source?: string;
    comment?: string;
    shards: ShardPlanShard[];
};

export type ShardSelection = {
    shared: string[];
    isolated: string[];
};

export type BalanceOptions = {
    shared: string[];
    isolated: string[];
    timings: Map<string, number>;
    shardCount: number;
};

export function parseShardPlan(raw: string): ShardPlan;

export function readShardPlan(file?: string): ShardPlan;

export function listSpecFiles(directory?: string): string[];

export function readTimings(input: string): Map<string, number>;

export function verifyShardPlan(plan: ShardPlan, available?: string[]): Map<string, number>;

export function selectShard(plan: ShardPlan, value?: string | null): ShardSelection;

export function balanceShards(options: BalanceOptions): {
    shards: ShardPlanShard[];
    load: number[];
};

export function buildShardPlan(options: BalanceOptions): {
    plan: ShardPlan;
    load: number[];
};
