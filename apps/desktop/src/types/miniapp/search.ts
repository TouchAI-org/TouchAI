export interface MiniappSearchInvocation {
    readonly input?: {
        readonly text?: string;
        readonly files: readonly {
            readonly id: string;
            readonly name: string;
            readonly kind: 'file' | 'image';
        }[];
    };
    readonly conversationId?: number;
    readonly draftVersion?: number;
}
