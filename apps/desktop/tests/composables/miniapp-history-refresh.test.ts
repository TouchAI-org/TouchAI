import { mockWindows } from '@tauri-apps/api/mocks';
import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

import { agentApiKey } from '@/app/api/agent';
import { initializeAgentWindow } from '@/app/bootstrap/agent';
let host: ReturnType<typeof initializeAgentWindow> | undefined;
async function mountAgent() {
    mockWindows('main');
    host = initializeAgentWindow();
    await host.ready;
    return mountComposable(
        () => useAgent(),
        (app) => app.provide(agentApiKey, host!.api)
    );
}
import { AppEvent, eventService } from '@/app/workflows/windows/events';
import { useAgent } from '@/composables/agent/useAgent';

import { mountComposable } from '../utils/composables';
import { miniappDatabase } from '../utils/miniappDatabase';

let database: ReturnType<typeof miniappDatabase>;
afterEach(async () => {
    await host?.dispose();
    host = undefined;
    database?.close();
});
function seed() {
    database.exec(
        "INSERT INTO sessions(id,session_id,title,model) VALUES(1,'first','First','model-a'),(2,'second','Second','model-b')"
    );
}
function insertSummary(sessionId: number, text: string) {
    const message = database
        .prepare("INSERT INTO messages(session_id,role) VALUES(?,'assistant')")
        .run(sessionId).lastInsertRowid;
    database
        .prepare(
            "INSERT INTO message_parts(message_id,type,content,sort_order) VALUES(?,'text',?,0)"
        )
        .run(message, text);
}

describe('given Miniapps can insert results from another window', () => {
    it('user when a saved insertion arrives sees updated history without changing conversation selection', async () => {
        database = miniappDatabase();
        seed();
        const mounted = await mountAgent();
        await mounted.result.openSession(1);
        insertSummary(1, 'Saved calculation');
        await eventService.emit(AppEvent.MINIAPP_CONVERSATION_CHANGED, { sessionId: 1 });
        await flushPromises();
        expect(mounted.result.currentSessionId.value).toBe(1);
        expect(mounted.result.sessionHistory.value.map((item) => item.content)).toContain(
            'Saved calculation'
        );
        mounted.unmount();
    });
    it('user when switching conversations during a refresh keeps the new history after the old read completes', async () => {
        let hold = false;
        let release: (() => void) | undefined;
        database = miniappDatabase((sql, result) => {
            if (hold && sql.includes('"sessions"')) {
                hold = false;
                return new Promise((resolve) => {
                    release = () => resolve(result);
                });
            }
            return result;
        });
        seed();
        insertSummary(2, 'Second conversation');
        const mounted = await mountAgent();
        await mounted.result.openSession(1);
        insertSummary(1, 'Late first conversation');
        hold = true;
        await eventService.emit(AppEvent.MINIAPP_CONVERSATION_CHANGED, { sessionId: 1 });
        await flushPromises();
        expect(release).toBeDefined();
        await mounted.result.openSession(2);
        release!();
        await flushPromises();
        expect(mounted.result.currentSessionId.value).toBe(2);
        expect(mounted.result.sessionHistory.value.map((item) => item.content)).toContain(
            'Second conversation'
        );
        expect(mounted.result.sessionHistory.value.map((item) => item.content)).not.toContain(
            'Late first conversation'
        );
        mounted.unmount();
    });
});
