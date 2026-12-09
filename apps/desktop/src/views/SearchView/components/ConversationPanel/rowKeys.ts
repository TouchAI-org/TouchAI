import type { SessionMessage } from '@/app/api/agent/history';

/** A live prompt gains its storage ID after mounting; replay uses that ID as its message ID. */
export function conversationRowKeys(messages: SessionMessage[], previous?: Map<string, string>) {
    const keys = new Map<string, string>();
    let prompt: string | undefined;
    let replies = 0;
    for (const message of messages) {
        if (message.role === 'user') {
            const stored = message.sourceMessageId ? `user-${message.sourceMessageId}` : message.id;
            prompt = previous?.get(message.id) ?? previous?.get(stored) ?? message.id;
            keys.set(stored, prompt);
            keys.set(message.id, prompt);
            replies = 0;
        } else if (prompt && !message.isRetrying && !message.isError && !message.isCancelled) {
            keys.set(message.id, `${prompt}:reply:${replies++}`);
        } else {
            keys.set(message.id, message.id);
        }
    }
    return keys;
}
