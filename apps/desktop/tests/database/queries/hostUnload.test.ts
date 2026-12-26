import { afterEach, beforeEach, expect, it } from 'vitest';

import { persistHostUnloadCancellation } from '@/database/queries/hostCancellation';

import { miniappDatabase } from '../../utils/miniappDatabase';

let database: ReturnType<typeof miniappDatabase>;
beforeEach(() => {
    database = miniappDatabase();
    database.exec(`
        INSERT INTO providers(id,name,driver,api_endpoint,logo) VALUES(1,'Test','openai','https://example.com','test');
        INSERT INTO models(id,provider_id,name,model_id) VALUES(1,1,'Test','test');
        INSERT INTO sessions(id,session_id,title,model) VALUES(1,'saved','Saved','test');
        INSERT INTO messages(id,session_id,role) VALUES(1,1,'assistant');
        INSERT INTO message_parts(message_id,type,content,sort_order) VALUES(1,'text','Saved answer',0);
        INSERT INTO session_turns(id,session_id,model_id,task_id,prompt_snapshot_json,status,response_message_id)
        VALUES(1,1,1,'active','{}','streaming',1),(2,1,1,'finished','{}','completed',1),(3,1,1,'unrelated','{}','streaming',NULL);
        INSERT INTO session_turn_attempts(id,turn_id,attempt_index,status,checkpoint_json,delivery_manifest_json)
        VALUES(1,1,1,'failed','{}','{}'),(2,1,2,'streaming','{}','{}'),(3,2,1,'completed','{}','{}'),(4,3,1,'streaming','{}','{}');
    `);
});
afterEach(() => database.close());

it('user given an interrupted turn when saving host cancellation then only its active attempt and turn end while saved output remains', async () => {
    await persistHostUnloadCancellation(1, 'active');
    await persistHostUnloadCancellation(1, 'active');
    expect(database.prepare('SELECT status FROM session_turns ORDER BY id').all()).toEqual([
        { status: 'cancelled' },
        { status: 'completed' },
        { status: 'streaming' },
    ]);
    expect(database.prepare('SELECT status FROM session_turn_attempts ORDER BY id').all()).toEqual([
        { status: 'failed' },
        { status: 'cancelled' },
        { status: 'completed' },
        { status: 'streaming' },
    ]);
    expect(
        database.prepare('SELECT finished_at FROM session_turn_attempts WHERE id=2').get()
    ).toEqual({
        finished_at: expect.any(String),
    });
    expect(database.prepare('SELECT content FROM message_parts').all()).toEqual([
        { content: 'Saved answer' },
    ]);
});

it('user given a completed or differently owned turn when an old host cancels then retains its status and attempts', async () => {
    await persistHostUnloadCancellation(1, 'different-task');
    await persistHostUnloadCancellation(2, 'finished');
    expect(database.prepare('SELECT status FROM session_turns ORDER BY id').all()).toEqual([
        { status: 'streaming' },
        { status: 'completed' },
        { status: 'streaming' },
    ]);
    expect(database.prepare('SELECT status FROM session_turn_attempts ORDER BY id').all()).toEqual([
        { status: 'failed' },
        { status: 'streaming' },
        { status: 'completed' },
        { status: 'streaming' },
    ]);
});

it('user given a failed cancellation write when saving then both statuses roll back and a later save succeeds', async () => {
    database.exec(
        "CREATE TEMP TRIGGER reject_cancel BEFORE UPDATE ON session_turns BEGIN SELECT RAISE(ABORT,'injected write failure'); END"
    );
    await expect(persistHostUnloadCancellation(1, 'active')).rejects.toThrow(
        'injected write failure'
    );
    expect(database.prepare('SELECT status FROM session_turn_attempts WHERE id=2').get()).toEqual({
        status: 'streaming',
    });
    expect(database.prepare('SELECT status FROM session_turns WHERE id=1').get()).toEqual({
        status: 'streaming',
    });
    database.exec('DROP TRIGGER reject_cancel');
    await persistHostUnloadCancellation(1, 'active');
    expect(database.prepare('SELECT status FROM session_turns WHERE id=1').get()).toEqual({
        status: 'cancelled',
    });
});
