export interface ComparisonStep {
    label: string;
    frame: 'tab' | 'home' | 'chat' | 'document' | 'copy' | 'paste' | 'compose' | 'invoke' | 'sent';
    shortcut?: readonly string[];
    switchesWindow?: boolean;
}

export interface ComparisonPath {
    id: 'legacy' | 'touchai';
    title: string;
    steps: readonly ComparisonStep[];
}

export const comparisonPaths: readonly ComparisonPath[] = [
    {
        id: 'legacy',
        title: '通常的路径',
        steps: [
            { label: '切到浏览器', frame: 'tab', switchesWindow: true },
            { label: '打开 AI 网页', frame: 'home' },
            { label: '新建对话', frame: 'chat' },
            { label: '切回原窗口', frame: 'document', switchesWindow: true },
            { label: '复制内容', frame: 'copy' },
            { label: '再切过去', frame: 'chat', switchesWindow: true },
            { label: '粘贴', frame: 'paste' },
            { label: '补充背景', frame: 'compose' },
            { label: '提问', frame: 'sent' },
        ],
    },
    {
        id: 'touchai',
        title: '用 TouchAI',
        steps: [
            { label: '复制', frame: 'copy', shortcut: ['Ctrl', 'C'] },
            { label: '唤起', frame: 'invoke', shortcut: ['Alt', 'Space'] },
            { label: '提问', frame: 'sent', shortcut: ['Enter'] },
        ],
    },
];
