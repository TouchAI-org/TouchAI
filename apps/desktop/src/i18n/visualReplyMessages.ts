export const visualReplyMessagesZhCN = {
    'visualReply.frame.title': '交互内容',
    'visualReply.frame.error': '无法显示交互内容：{message}',
    'visualReply.frame.failed': '交互内容失败',
    'visualReply.frame.invalid': '部分内容无法显示',
} as const;

export const visualReplyMessagesEnUS: Record<keyof typeof visualReplyMessagesZhCN, string> = {
    'visualReply.frame.title': 'Interactive content',
    'visualReply.frame.error': 'Could not display interactive content: {message}',
    'visualReply.frame.failed': 'Interactive content failed',
    'visualReply.frame.invalid': 'Some content could not be displayed',
};
