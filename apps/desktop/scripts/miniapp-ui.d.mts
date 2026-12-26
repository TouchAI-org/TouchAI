import type { Plugin } from 'vite';

export declare function buildMiniappUi(): Promise<{
    source: string;
    dependencies: string[];
}>;

export declare function miniappUiPlugin(): Plugin;
