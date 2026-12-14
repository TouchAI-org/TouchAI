import type { ModelSpeedMode } from '@touchai/models/contracts';

import type { ToolPermissionMode } from '@/config/permissions';
import { findMessagesBySessionId } from '@/database/queries/messages';
import {
    createSession as insertSession,
    dismissSessionTerminalStatus as dismissStatus,
    findSessionById,
    listSessions as selectSessions,
    updateSession as patchSession,
} from '@/database/queries/sessions';
import { findSessionTurnAttemptsBySessionId } from '@/database/queries/sessionTurnAttempts';
import {
    findLatestTurnOperationBySessionId,
    findSessionTurnsBySessionId,
} from '@/database/queries/sessionTurns';

import type {
    SessionHistoryData,
    SessionListItem,
    SessionListOptions,
} from '../contracts/historyRead';

export async function readSessionHistoryData(sessionId: number): Promise<SessionHistoryData> {
    const session = await findSessionById(sessionId);
    if (!session) throw new Error(`Session ${sessionId} not found`);
    const [messages, turns, attempts] = await Promise.all([
        findMessagesBySessionId(sessionId),
        findSessionTurnsBySessionId(sessionId),
        findSessionTurnAttemptsBySessionId(sessionId),
    ]);
    return {
        session: {
            id: session.id,
            session_id: session.session_id,
            title: session.title,
            model: session.model,
            permission_mode: session.permission_mode,
            speed_mode: session.speed_mode,
            provider_id: session.provider_id,
            created_at: session.created_at,
            updated_at: session.updated_at,
        },
        messages,
        turns,
        attempts,
    };
}

export async function createSession(
    title: string,
    model: string,
    providerId?: number | null,
    permissionMode?: string | null,
    speedMode: ModelSpeedMode = 'standard'
): Promise<number> {
    const session = await insertSession({
        session_id: crypto.randomUUID(),
        title,
        model,
        permission_mode: permissionMode ?? null,
        speed_mode: speedMode,
        provider_id: providerId ?? null,
    });
    return session.id;
}

export const readLatestTurnOperation = (sessionId: number) =>
    findLatestTurnOperationBySessionId(sessionId);

export const listSessions = (options: SessionListOptions = {}): Promise<SessionListItem[]> =>
    selectSessions(options);
export const dismissSessionTerminalStatus = (sessionId: number) => dismissStatus(sessionId);
export const updateSessionPermissionMode = (
    sessionId: number,
    permissionMode: ToolPermissionMode
) => patchSession({ id: sessionId, sessionPatch: { permission_mode: permissionMode } });
export const updateSessionSpeedMode = (sessionId: number, speedMode: ModelSpeedMode) =>
    patchSession({ id: sessionId, sessionPatch: { speed_mode: speedMode } });
