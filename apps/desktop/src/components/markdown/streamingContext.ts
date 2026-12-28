import type { ComputedRef, InjectionKey } from 'vue';

export const MARKDOWN_STREAM_ACTIVE_KEY: InjectionKey<ComputedRef<boolean>> =
    Symbol('markdown-stream-active');
