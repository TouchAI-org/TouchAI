-- Chat-only imports still need local identity rows for turns and tool parts.
-- Copy metadata only: credentials and executable MCP configuration never cross the
-- chat-only boundary. Model and tool imports restore configuration separately.
CREATE TEMP TABLE temp_history_models AS
SELECT id, provider_id, name, model_id FROM imported.models WHERE id IN (
    SELECT model_id FROM imported.session_turns
    UNION SELECT json_extract(checkpoint_json, '$.activeModelId') FROM imported.session_turn_attempts
    UNION SELECT json_extract(data, '$.modelId') FROM imported.message_parts WHERE type = 'context_compaction'
    UNION SELECT model.id FROM imported.models AS model
        INNER JOIN imported.session_pending_messages AS pending
        ON pending.model_id = model.model_id AND pending.provider_id = model.provider_id
);

INSERT INTO main.providers (name, driver, api_endpoint, logo, enabled)
SELECT source.name, source.driver, '', '', 0
FROM imported.providers AS source
WHERE source.id IN (
    SELECT provider_id FROM temp_history_models
    UNION SELECT provider_id FROM imported.sessions
    UNION SELECT provider_id FROM imported.session_pending_messages
    UNION SELECT json_extract(data, '$.providerId') FROM imported.message_parts WHERE type = 'context_compaction'
) AND NOT EXISTS (
    SELECT 1
    FROM main.providers AS target
    WHERE target.name = source.name
      AND target.driver = source.driver
);

CREATE TEMP TABLE temp_provider_map (
    source_provider_id INTEGER PRIMARY KEY,
    target_provider_id INTEGER NOT NULL
);

INSERT INTO temp_provider_map (source_provider_id, target_provider_id)
SELECT source.id, target.id
FROM imported.providers AS source
INNER JOIN main.providers AS target
    ON target.name = source.name
   AND target.driver = source.driver;

-- Models are non-sensitive metadata, so create missing identities without changing
-- the target's default model selection during a chat-only import.
INSERT INTO main.models (provider_id, name, model_id)
SELECT provider_map.target_provider_id, source.name, source.model_id
FROM temp_history_models AS source
INNER JOIN temp_provider_map AS provider_map
    ON provider_map.source_provider_id = source.provider_id
WHERE NOT EXISTS (
    SELECT 1
    FROM main.models AS target
    WHERE target.provider_id = provider_map.target_provider_id
      AND target.model_id = source.model_id
);

CREATE TEMP TABLE temp_model_map (
    source_model_id INTEGER PRIMARY KEY,
    target_model_id INTEGER NOT NULL
);

INSERT INTO temp_model_map (source_model_id, target_model_id)
SELECT source.id, target.id
FROM imported.models AS source
INNER JOIN temp_provider_map AS provider_map
    ON provider_map.source_provider_id = source.provider_id
INNER JOIN main.models AS target
    ON target.provider_id = provider_map.target_provider_id
   AND target.model_id = source.model_id;

-- Tool parts retain their server identity in data. Create disabled metadata-only
-- placeholders so a missing source server can never resolve to an unrelated local id.
INSERT INTO main.mcp_servers (name, transport_type, enabled)
SELECT source.name, source.transport_type, 0
FROM imported.mcp_servers AS source
WHERE source.id IN (SELECT server_id FROM imported.message_parts WHERE tool_kind = 'mcp') AND NOT EXISTS (
    SELECT 1
    FROM main.mcp_servers AS target
    WHERE target.name = source.name
);

CREATE TEMP TABLE temp_mcp_server_map (
    source_server_id INTEGER PRIMARY KEY,
    target_server_id INTEGER NOT NULL
);

INSERT INTO temp_mcp_server_map (source_server_id, target_server_id)
SELECT source.id, target.id
FROM imported.mcp_servers AS source
INNER JOIN main.mcp_servers AS target
    ON target.name = source.name;

INSERT INTO main.sessions (
    session_id, title, model, provider_id, permission_mode, speed_mode, last_message_preview, last_message_at,
    message_count, status_badge_dismissed_turn_id, pinned_at, archived_at, created_at, updated_at
)
SELECT
    source_sessions.session_id,
    source_sessions.title,
    source_sessions.model,
    provider_map.target_provider_id,
    source_sessions.permission_mode,
    source_sessions.speed_mode,
    source_sessions.last_message_preview,
    source_sessions.last_message_at,
    source_sessions.message_count,
    NULL,
    source_sessions.pinned_at,
    source_sessions.archived_at,
    source_sessions.created_at,
    source_sessions.updated_at
FROM imported.sessions AS source_sessions
LEFT JOIN temp_provider_map AS provider_map
    ON provider_map.source_provider_id = source_sessions.provider_id
WHERE true
ON CONFLICT(session_id) DO UPDATE SET
    title = excluded.title,
    model = excluded.model,
    provider_id = excluded.provider_id,
    permission_mode = excluded.permission_mode,
    speed_mode = excluded.speed_mode,
    last_message_preview = excluded.last_message_preview,
    last_message_at = excluded.last_message_at,
    message_count = excluded.message_count,
    status_badge_dismissed_turn_id = excluded.status_badge_dismissed_turn_id,
    pinned_at = excluded.pinned_at,
    archived_at = excluded.archived_at,
    updated_at = excluded.updated_at;

CREATE TEMP TABLE temp_session_map (
    source_session_id INTEGER PRIMARY KEY,
    target_session_id INTEGER NOT NULL
);

INSERT INTO temp_session_map (source_session_id, target_session_id)
SELECT
    source_sessions.id,
    target_sessions.id
FROM imported.sessions AS source_sessions
INNER JOIN main.sessions AS target_sessions
    ON target_sessions.session_id = source_sessions.session_id;

-- Pending messages keep their stable queue ids and attachment hashes. New rows
-- append after any local queue for the same session so the unique position
-- index remains valid during repeated imports.
INSERT INTO main.session_pending_messages (
    id, session_id, position, prompt, model_id, provider_id,
    payload_version, payload_json, created_at, updated_at
)
SELECT
    source_pending.id,
    session_map.target_session_id,
    coalesce((
        SELECT max(target_pending.position)
        FROM main.session_pending_messages AS target_pending
        WHERE target_pending.session_id = session_map.target_session_id
    ), -1) + ROW_NUMBER() OVER (
        PARTITION BY session_map.target_session_id
        ORDER BY source_pending.position, source_pending.id
    ),
    source_pending.prompt,
    source_pending.model_id,
    provider_map.target_provider_id,
    source_pending.payload_version,
    source_pending.payload_json,
    source_pending.created_at,
    source_pending.updated_at
FROM imported.session_pending_messages AS source_pending
INNER JOIN temp_session_map AS session_map
    ON session_map.source_session_id = source_pending.session_id
LEFT JOIN temp_provider_map AS provider_map
    ON provider_map.source_provider_id = source_pending.provider_id
WHERE true
ON CONFLICT(id) DO UPDATE SET
    prompt = excluded.prompt,
    model_id = excluded.model_id,
    provider_id = excluded.provider_id,
    payload_version = excluded.payload_version,
    payload_json = excluded.payload_json,
    updated_at = excluded.updated_at;

INSERT INTO main.attachments (
    hash, type, original_name, origin_path, mime_type, size, created_at
)
SELECT
    source_attachments.hash,
    source_attachments.type,
    source_attachments.original_name,
    source_attachments.origin_path,
    source_attachments.mime_type,
    source_attachments.size,
    source_attachments.created_at
FROM imported.attachments AS source_attachments
WHERE NOT EXISTS (
    SELECT 1
    FROM main.attachments AS existing_attachments
    WHERE existing_attachments.hash = source_attachments.hash
);

INSERT INTO main.attachment_remote_refs (
    attachment_id, provider_id, transport_kind, remote_ref, mime_type,
    expires_at, last_used_at, created_at, updated_at
)
SELECT
    target_attachments.id,
    provider_map.target_provider_id,
    source_refs.transport_kind,
    source_refs.remote_ref,
    source_refs.mime_type,
    source_refs.expires_at,
    source_refs.last_used_at,
    source_refs.created_at,
    source_refs.updated_at
FROM imported.attachment_remote_refs AS source_refs
INNER JOIN imported.attachments AS source_attachments
    ON source_attachments.id = source_refs.attachment_id
INNER JOIN main.attachments AS target_attachments
    ON target_attachments.hash = source_attachments.hash
INNER JOIN temp_provider_map AS provider_map
    ON provider_map.source_provider_id = source_refs.provider_id
ON CONFLICT(attachment_id, provider_id, transport_kind) DO UPDATE SET
    remote_ref = excluded.remote_ref,
    mime_type = excluded.mime_type,
    expires_at = excluded.expires_at,
    last_used_at = excluded.last_used_at,
    updated_at = excluded.updated_at;

CREATE TEMP TABLE temp_ranked_source_messages AS
SELECT
    source_messages.id AS source_message_id,
    session_map.target_session_id,
    source_messages.role,
    source_messages.created_at,
    source_messages.updated_at,
    ROW_NUMBER() OVER (
        PARTITION BY session_map.target_session_id, source_messages.role, source_messages.created_at
        ORDER BY source_messages.id
    ) AS occurrence_index
FROM imported.messages AS source_messages
INNER JOIN temp_session_map AS session_map
    ON session_map.source_session_id = source_messages.session_id;

CREATE TEMP TABLE temp_ranked_target_messages AS
SELECT
    target_messages.id AS target_message_id,
    target_messages.session_id AS target_session_id,
    target_messages.role,
    target_messages.created_at,
    ROW_NUMBER() OVER (
        PARTITION BY target_messages.session_id, target_messages.role, target_messages.created_at
        ORDER BY target_messages.id
    ) AS occurrence_index
FROM main.messages AS target_messages
WHERE target_messages.session_id IN (
    SELECT target_session_id
    FROM temp_session_map
);

CREATE TEMP TABLE temp_new_message_map AS
SELECT source_messages.source_message_id,
       (SELECT max(coalesce(max(id), 0), coalesce((SELECT seq FROM main.sqlite_sequence WHERE name = 'messages'), 0)) FROM main.messages) + ROW_NUMBER() OVER (ORDER BY source_messages.source_message_id) AS target_message_id
FROM temp_ranked_source_messages AS source_messages
LEFT JOIN temp_ranked_target_messages AS target_messages
    ON target_messages.target_session_id = source_messages.target_session_id
   AND target_messages.role = source_messages.role
   AND target_messages.created_at = source_messages.created_at
   AND target_messages.occurrence_index = source_messages.occurrence_index
WHERE target_messages.target_message_id IS NULL;

INSERT INTO main.messages (id, session_id, role, created_at, updated_at)
SELECT message_map.target_message_id, source_messages.target_session_id,
       source_messages.role, source_messages.created_at, source_messages.updated_at
FROM temp_ranked_source_messages AS source_messages
INNER JOIN temp_new_message_map AS message_map
    ON message_map.source_message_id = source_messages.source_message_id;

CREATE TEMP TABLE temp_message_map (
    source_message_id INTEGER PRIMARY KEY,
    target_message_id INTEGER NOT NULL
);

-- Match existing messages by stable position, not their current parts. This lets
-- repeated imports complete an interrupted message instead of creating a duplicate.
INSERT INTO temp_message_map (source_message_id, target_message_id)
SELECT
    source_messages.source_message_id,
    target_messages.target_message_id
FROM temp_ranked_source_messages AS source_messages
INNER JOIN temp_ranked_target_messages AS target_messages
    ON target_messages.target_session_id = source_messages.target_session_id
   AND target_messages.role = source_messages.role
   AND target_messages.created_at = source_messages.created_at
   AND target_messages.occurrence_index = source_messages.occurrence_index;

INSERT INTO temp_message_map (source_message_id, target_message_id)
SELECT source_message_id, target_message_id
FROM temp_new_message_map;

CREATE TEMP TABLE temp_resolved_message_parts AS
SELECT
    source_parts.message_id AS source_message_id,
    source_messages.session_id AS source_session_id,
    message_map.target_message_id AS message_id,
    source_parts.type,
    source_parts.content,
    -- Remap references at the write boundary; never copy or mutate the source parts.
    CASE
        WHEN source_parts.type = 'attachment' THEN json_set(source_parts.data, '$.attachmentId', (
            SELECT target_attachments.id
            FROM imported.attachments AS source_attachments
            INNER JOIN main.attachments AS target_attachments
                ON target_attachments.hash = source_attachments.hash
            WHERE source_attachments.id = source_parts.attachment_id
        ))
        WHEN source_parts.type = 'tool_call'
             AND json_extract(source_parts.data, '$.toolKind') = 'mcp'
        THEN json_set(source_parts.data, '$.server_id', (
            SELECT server_map.target_server_id
            FROM temp_mcp_server_map AS server_map
            WHERE server_map.source_server_id = json_extract(source_parts.data, '$.server_id')
        ))
        WHEN source_parts.type = 'context_compaction' AND json_extract(source_parts.data, '$.version') = 2
        THEN json_patch(source_parts.data, json_object(
            'firstKeptMessageId', coalesce((
                SELECT mapping.target_message_id FROM temp_message_map AS mapping
                INNER JOIN imported.messages AS reference ON reference.id = mapping.source_message_id
                WHERE reference.id = json_extract(source_parts.data, '$.firstKeptMessageId')
                  AND reference.session_id = source_messages.session_id
            ), json_extract(source_parts.data, '$.firstKeptMessageId')),
            'systemMessageIds', json((
                SELECT json_group_array(coalesce(mapping.target_message_id, reference.value))
                FROM json_each(source_parts.data, '$.systemMessageIds') AS reference
                LEFT JOIN imported.messages AS reference_message ON reference_message.id = reference.value
                    AND reference_message.session_id = source_messages.session_id
                LEFT JOIN temp_message_map AS mapping ON mapping.source_message_id = reference_message.id
            )),
            'providerId', (SELECT target_provider_id FROM temp_provider_map
                WHERE source_provider_id = json_extract(source_parts.data, '$.providerId'))
        ))
        ELSE source_parts.data
    END AS data,
    source_parts.started_at,
    source_parts.ended_at,
    source_parts.sort_order,
    source_parts.created_at,
    source_parts.updated_at
FROM imported.message_parts AS source_parts
INNER JOIN imported.messages AS source_messages ON source_messages.id = source_parts.message_id
INNER JOIN temp_message_map AS message_map
    ON message_map.source_message_id = source_parts.message_id;

-- Avoid rescanning the imported parts for every source message during prefix validation.
CREATE INDEX temp.temp_context_parts_by_message ON temp_resolved_message_parts (message_id, sort_order);

-- Compare semantic parts before overwriting them; timestamps are not revisions.
CREATE TEMP TABLE temp_context_changed_messages AS
SELECT target.target_message_id AS message_id
FROM temp_ranked_target_messages AS target
WHERE target.target_message_id IN (SELECT target_message_id FROM temp_message_map)
  AND (EXISTS (
      SELECT type, content, data, sort_order FROM main.message_parts
      WHERE message_id = target.target_message_id AND type NOT IN ('context_compaction', 'llm_call')
      EXCEPT
      SELECT type, content, data, sort_order FROM temp_resolved_message_parts
      WHERE message_id = target.target_message_id AND type NOT IN ('context_compaction', 'llm_call')
  ) OR EXISTS (
      SELECT type, content, data, sort_order FROM temp_resolved_message_parts
      WHERE message_id = target.target_message_id AND type NOT IN ('context_compaction', 'llm_call')
      EXCEPT
      SELECT type, content, data, sort_order FROM main.message_parts
      WHERE message_id = target.target_message_id AND type NOT IN ('context_compaction', 'llm_call')
  ));

CREATE TEMP TABLE temp_context_message_order AS
SELECT source.session_id, mapping.source_message_id, mapping.target_message_id,
       lag(mapping.target_message_id) OVER (PARTITION BY source.session_id ORDER BY source.id) AS previous_target_id
FROM temp_message_map AS mapping
INNER JOIN imported.messages AS source ON source.id = mapping.source_message_id;

CREATE INDEX temp.temp_context_order_by_session ON temp_context_message_order (session_id, target_message_id);

UPDATE main.message_parts AS checkpoint
SET data = json_set(data, '$.invalidatedAt', coalesce(json_extract(data, '$.invalidatedAt'), unixepoch() * 1000))
WHERE checkpoint.type = 'context_compaction' AND json_extract(data, '$.version') = 2
  AND EXISTS (
      SELECT 1 FROM temp_context_changed_messages AS changed
      INNER JOIN main.messages AS source ON source.id = changed.message_id
      INNER JOIN main.messages AS owner ON owner.id = checkpoint.message_id
      WHERE source.session_id = owner.session_id
        AND changed.message_id < json_extract(checkpoint.data, '$.firstKeptMessageId')
  );

-- Remapping a boundary is valid only if its source prefix is also the target prefix.
-- Keep invalidated records as timeline evidence instead of accepting a guessed range.
UPDATE temp_resolved_message_parts AS checkpoint
SET data = json_set(data, '$.invalidatedAt', coalesce(json_extract(data, '$.invalidatedAt'), (
    SELECT json_extract(previous.data, '$.invalidatedAt') FROM main.message_parts AS previous
    WHERE previous.message_id = checkpoint.message_id AND previous.type = 'context_compaction'
      AND json_extract(previous.data, '$.id') = json_extract(checkpoint.data, '$.id')
), unixepoch() * 1000))
WHERE checkpoint.type = 'context_compaction' AND json_extract(checkpoint.data, '$.version') = 2
  AND (
      json_extract(checkpoint.data, '$.firstKeptMessageId') > checkpoint.message_id
      OR EXISTS (
          SELECT 1 FROM imported.message_parts AS original
          WHERE original.message_id = checkpoint.source_message_id AND original.sort_order = checkpoint.sort_order
            AND (
                json_extract(original.data, '$.firstKeptMessageId') > original.message_id
                OR EXISTS (SELECT 1 FROM json_each(original.data, '$.systemMessageIds') AS reference
                    WHERE NOT EXISTS (SELECT 1 FROM imported.messages AS message
                        WHERE message.id = reference.value AND message.role = 'system'
                          AND message.id < json_extract(original.data, '$.firstKeptMessageId')))
            )
      )
      OR
      EXISTS (
          SELECT 1 FROM imported.message_parts AS original,
              json_each(json_insert(json_extract(original.data, '$.systemMessageIds'), '$[#]',
                  json_extract(original.data, '$.firstKeptMessageId'))) AS reference
          WHERE original.message_id = checkpoint.source_message_id AND original.sort_order = checkpoint.sort_order
            AND reference.value IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM imported.messages AS referenced
                WHERE referenced.id = reference.value AND referenced.session_id = checkpoint.source_session_id
            )
      )
      OR EXISTS (SELECT 1 FROM temp_context_message_order
          WHERE session_id = checkpoint.source_session_id AND target_message_id <= previous_target_id)
      OR EXISTS (
          SELECT 1 FROM main.messages AS retained
          INNER JOIN main.messages AS owner ON owner.id = checkpoint.message_id
          WHERE retained.session_id = owner.session_id
            AND retained.id < json_extract(checkpoint.data, '$.firstKeptMessageId')
            AND NOT EXISTS (SELECT 1 FROM temp_context_message_order AS mapping
                WHERE mapping.session_id = checkpoint.source_session_id AND mapping.target_message_id = retained.id)
      )
      OR EXISTS (
          SELECT 1 FROM temp_context_changed_messages AS changed
          INNER JOIN main.messages AS message ON message.id = changed.message_id
          INNER JOIN main.messages AS owner ON owner.id = checkpoint.message_id
          WHERE message.session_id = owner.session_id AND message.id < json_extract(checkpoint.data, '$.firstKeptMessageId')
      )
      OR EXISTS (SELECT 1 FROM main.message_parts AS previous
          WHERE previous.message_id = checkpoint.message_id AND previous.type = 'context_compaction'
            AND json_extract(previous.data, '$.id') = json_extract(checkpoint.data, '$.id')
            AND json_extract(previous.data, '$.invalidatedAt') IS NOT NULL)
  );

-- Synchronize parts by the message-local sort key. Unchanged part rows retain
-- their IDs; removed parts disappear and new parts are inserted.
DELETE FROM main.message_parts AS target_parts
WHERE target_parts.message_id IN (SELECT target_message_id FROM temp_message_map)
  AND NOT EXISTS (SELECT 1 FROM temp_resolved_message_parts AS source_parts
      WHERE source_parts.message_id = target_parts.message_id AND source_parts.sort_order = target_parts.sort_order);

INSERT INTO main.message_parts (message_id, type, content, data, started_at, ended_at, sort_order, created_at, updated_at)
SELECT message_id, type, content, data, started_at, ended_at, sort_order, created_at, updated_at
FROM temp_resolved_message_parts WHERE true
ON CONFLICT(message_id, sort_order) DO UPDATE SET
    type = excluded.type,
    content = excluded.content,
    data = excluded.data,
    started_at = excluded.started_at,
    ended_at = excluded.ended_at,
    created_at = excluded.created_at,
    updated_at = excluded.updated_at;

UPDATE main.messages
SET updated_at = (
    SELECT source_messages.updated_at
    FROM imported.messages AS source_messages
    INNER JOIN temp_message_map AS message_map
        ON message_map.source_message_id = source_messages.id
    WHERE message_map.target_message_id = main.messages.id
)
WHERE id IN (SELECT target_message_id FROM temp_message_map);

CREATE TEMP TABLE temp_resolved_turns AS
SELECT
    source_turns.id AS source_turn_id,
    session_map.target_session_id,
    model_map.target_model_id,
    source_turns.model_name,
    source_turns.provider_name,
    source_turns.task_id,
    source_turns.execution_mode,
    -- Keys are persisted message ids; remap them through the same message map.
    -- Unknown keys are dropped instead of risking a collision with another message.
    CASE
        WHEN json_type(source_turns.prompt_snapshot_json, '$.messageInputSnapshots') = 'object'
        THEN json_set(
            source_turns.prompt_snapshot_json,
            '$.messageInputSnapshots',
            json(coalesce((
                SELECT json_group_object(
                    CAST(message_map.target_message_id AS TEXT),
                    json(snapshot.value)
                )
                FROM json_each(
                    source_turns.prompt_snapshot_json,
                    '$.messageInputSnapshots'
                ) AS snapshot
                INNER JOIN imported.messages AS source_message
                    ON source_message.id = CAST(snapshot.key AS INTEGER)
                   AND source_message.session_id = source_turns.session_id
                INNER JOIN temp_message_map AS message_map
                    ON message_map.source_message_id = source_message.id
                WHERE snapshot.type = 'object'
            ), '{}'))
        )
        ELSE source_turns.prompt_snapshot_json
    END AS prompt_snapshot_json,
    prompt_message_map.target_message_id AS target_prompt_message_id,
    response_message_map.target_message_id AS target_response_message_id,
    source_turns.status,
    source_turns.error_message,
    source_turns.tokens_used,
    source_turns.duration_ms,
    source_turns.input_tokens, source_turns.output_tokens, source_turns.cache_read_tokens,
    source_turns.cache_write_tokens, source_turns.reasoning_tokens, source_turns.total_cost_micros,
    source_turns.unpriced_calls, source_turns.ttft_ms, source_turns.first_text_ms,
    source_turns.llm_call_count, source_turns.tool_call_count, source_turns.kind,
    source_turns.model_switch_count, source_turns.tool_argument_error_count,
    source_turns.empty_response_count, source_turns.hit_iteration_ceiling,
    source_turns.error_code, source_turns.retry_scope, source_turns.prompt_breakdown_json,
    source_turns.created_at,
    source_turns.updated_at
FROM imported.session_turns AS source_turns
LEFT JOIN temp_session_map AS session_map
    ON session_map.source_session_id = source_turns.session_id
LEFT JOIN temp_model_map AS model_map
    ON model_map.source_model_id = source_turns.model_id
LEFT JOIN temp_message_map AS prompt_message_map
    ON prompt_message_map.source_message_id = source_turns.prompt_message_id
LEFT JOIN temp_message_map AS response_message_map
    ON response_message_map.source_message_id = source_turns.response_message_id;

UPDATE temp_resolved_turns
SET prompt_snapshot_json = json_set(
    prompt_snapshot_json,
    '$.attachments',
    json((
        SELECT json_group_array(
            json_set(
                attachment.value,
                '$.attachmentId',
                coalesce((
                    SELECT target_attachment.id
                    FROM imported.attachments AS source_attachment
                    INNER JOIN main.attachments AS target_attachment
                        ON target_attachment.hash = source_attachment.hash
                    WHERE source_attachment.id = json_extract(attachment.value, '$.attachmentId')
                ), json_extract(attachment.value, '$.attachmentId'))
            )
        )
        FROM json_each(temp_resolved_turns.prompt_snapshot_json, '$.attachments') AS attachment
    ))
)
WHERE json_type(prompt_snapshot_json, '$.attachments') = 'array';

INSERT INTO main.session_turns (
    session_id, model_id, model_name, provider_name, task_id, execution_mode, prompt_snapshot_json,
    prompt_message_id, response_message_id, status, error_message,
    tokens_used, duration_ms, input_tokens, output_tokens, cache_read_tokens,
    cache_write_tokens, reasoning_tokens, total_cost_micros, unpriced_calls,
    ttft_ms, first_text_ms, llm_call_count, tool_call_count, kind,
    model_switch_count, tool_argument_error_count, empty_response_count, hit_iteration_ceiling,
    error_code, retry_scope, prompt_breakdown_json, created_at, updated_at
)
SELECT
    resolved_turns.target_session_id,
    resolved_turns.target_model_id,
    resolved_turns.model_name,
    resolved_turns.provider_name,
    resolved_turns.task_id,
    resolved_turns.execution_mode,
    resolved_turns.prompt_snapshot_json,
    resolved_turns.target_prompt_message_id,
    resolved_turns.target_response_message_id,
    resolved_turns.status,
    resolved_turns.error_message,
    resolved_turns.tokens_used,
    resolved_turns.duration_ms,
    resolved_turns.input_tokens, resolved_turns.output_tokens, resolved_turns.cache_read_tokens,
    resolved_turns.cache_write_tokens, resolved_turns.reasoning_tokens, resolved_turns.total_cost_micros,
    resolved_turns.unpriced_calls, resolved_turns.ttft_ms, resolved_turns.first_text_ms,
    resolved_turns.llm_call_count, resolved_turns.tool_call_count, resolved_turns.kind,
    resolved_turns.model_switch_count, resolved_turns.tool_argument_error_count,
    resolved_turns.empty_response_count, resolved_turns.hit_iteration_ceiling,
    resolved_turns.error_code, resolved_turns.retry_scope, resolved_turns.prompt_breakdown_json,
    resolved_turns.created_at,
    resolved_turns.updated_at
FROM temp_resolved_turns AS resolved_turns
WHERE NOT EXISTS (
    SELECT 1
    FROM main.session_turns AS existing_turns
    WHERE existing_turns.task_id = resolved_turns.task_id
);

CREATE TEMP TABLE temp_turn_map (
    source_turn_id INTEGER PRIMARY KEY,
    target_turn_id INTEGER NOT NULL
);

INSERT INTO temp_turn_map (source_turn_id, target_turn_id)
SELECT
    resolved_turns.source_turn_id,
    MIN(target_turns.id) AS target_turn_id
FROM temp_resolved_turns AS resolved_turns
INNER JOIN main.session_turns AS target_turns
    ON target_turns.task_id = resolved_turns.task_id
GROUP BY resolved_turns.source_turn_id;

UPDATE main.sessions
SET status_badge_dismissed_turn_id = (
    SELECT turn_map.target_turn_id
    FROM imported.sessions AS source_sessions
    INNER JOIN temp_session_map AS session_map
        ON session_map.source_session_id = source_sessions.id
    LEFT JOIN temp_turn_map AS turn_map
        ON turn_map.source_turn_id = source_sessions.status_badge_dismissed_turn_id
    WHERE session_map.target_session_id = main.sessions.id
)
WHERE id IN (SELECT target_session_id FROM temp_session_map);

UPDATE main.session_turns
SET (session_id, model_id, model_name, provider_name, prompt_message_id, response_message_id, status, error_message, tokens_used, duration_ms,
     execution_mode, prompt_snapshot_json, input_tokens, output_tokens, cache_read_tokens,
     cache_write_tokens, reasoning_tokens, total_cost_micros, unpriced_calls, ttft_ms, first_text_ms,
     llm_call_count, tool_call_count, kind, model_switch_count, tool_argument_error_count,
     empty_response_count, hit_iteration_ceiling, error_code, retry_scope, prompt_breakdown_json, updated_at) = (
    SELECT
        coalesce(resolved_turns.target_session_id, main.session_turns.session_id),
        coalesce(resolved_turns.target_model_id, main.session_turns.model_id),
        coalesce(main.session_turns.model_name, resolved_turns.model_name),
        coalesce(main.session_turns.provider_name, resolved_turns.provider_name),
        coalesce(resolved_turns.target_prompt_message_id, main.session_turns.prompt_message_id),
        resolved_turns.target_response_message_id, resolved_turns.status,
        resolved_turns.error_message, resolved_turns.tokens_used, resolved_turns.duration_ms,
        resolved_turns.execution_mode, resolved_turns.prompt_snapshot_json,
        resolved_turns.input_tokens, resolved_turns.output_tokens, resolved_turns.cache_read_tokens,
        resolved_turns.cache_write_tokens, resolved_turns.reasoning_tokens, resolved_turns.total_cost_micros,
        resolved_turns.unpriced_calls, resolved_turns.ttft_ms, resolved_turns.first_text_ms,
        resolved_turns.llm_call_count, resolved_turns.tool_call_count, resolved_turns.kind,
        resolved_turns.model_switch_count, resolved_turns.tool_argument_error_count,
        resolved_turns.empty_response_count, resolved_turns.hit_iteration_ceiling,
        resolved_turns.error_code, resolved_turns.retry_scope, resolved_turns.prompt_breakdown_json, resolved_turns.updated_at
    FROM temp_turn_map AS turn_map
    INNER JOIN temp_resolved_turns AS resolved_turns
        ON resolved_turns.source_turn_id = turn_map.source_turn_id
    WHERE turn_map.target_turn_id = main.session_turns.id
)
WHERE id IN (SELECT target_turn_id FROM temp_turn_map);

INSERT INTO main.session_turn_attempts (
    turn_id, attempt_index, max_retries, status, checkpoint_json,
    delivery_manifest_json, error_message, duration_ms, input_tokens, output_tokens,
    cache_read_tokens, cache_write_tokens, reasoning_tokens, total_cost_micros,
    unpriced_calls, ttft_ms, llm_call_count, started_at, finished_at, created_at, updated_at
)
SELECT
    turn_map.target_turn_id,
    source_attempts.attempt_index,
    source_attempts.max_retries,
    source_attempts.status,
    CASE
        WHEN json_type(source_attempts.checkpoint_json, '$.activeModelId') = 'integer'
        THEN json_set(source_attempts.checkpoint_json, '$.activeModelId', (
            SELECT model_map.target_model_id
            FROM temp_model_map AS model_map
            WHERE model_map.source_model_id = json_extract(
                source_attempts.checkpoint_json, '$.activeModelId'
            )
        ))
        ELSE source_attempts.checkpoint_json
    END,
    source_attempts.delivery_manifest_json,
    source_attempts.error_message,
    source_attempts.duration_ms,
    source_attempts.input_tokens, source_attempts.output_tokens, source_attempts.cache_read_tokens,
    source_attempts.cache_write_tokens, source_attempts.reasoning_tokens, source_attempts.total_cost_micros,
    source_attempts.unpriced_calls, source_attempts.ttft_ms, source_attempts.llm_call_count,
    source_attempts.started_at,
    source_attempts.finished_at,
    source_attempts.created_at,
    source_attempts.updated_at
FROM imported.session_turn_attempts AS source_attempts
INNER JOIN temp_turn_map AS turn_map
    ON turn_map.source_turn_id = source_attempts.turn_id
ON CONFLICT(turn_id, attempt_index) DO UPDATE SET
    max_retries = excluded.max_retries,
    status = excluded.status,
    checkpoint_json = excluded.checkpoint_json,
    delivery_manifest_json = excluded.delivery_manifest_json,
    error_message = excluded.error_message,
    duration_ms = excluded.duration_ms,
    input_tokens = excluded.input_tokens,
    output_tokens = excluded.output_tokens,
    cache_read_tokens = excluded.cache_read_tokens,
    cache_write_tokens = excluded.cache_write_tokens,
    reasoning_tokens = excluded.reasoning_tokens,
    total_cost_micros = excluded.total_cost_micros,
    unpriced_calls = excluded.unpriced_calls,
    ttft_ms = excluded.ttft_ms,
    llm_call_count = excluded.llm_call_count,
    started_at = excluded.started_at,
    finished_at = excluded.finished_at,
    updated_at = excluded.updated_at;

-- Import workspace lives only for this transaction, not the pooled connection.
DROP TABLE temp.temp_turn_map;
DROP TABLE temp.temp_resolved_turns;
DROP TABLE temp.temp_context_message_order;
DROP TABLE temp.temp_context_changed_messages;
DROP TABLE temp.temp_resolved_message_parts;
DROP TABLE temp.temp_message_map;
DROP TABLE temp.temp_new_message_map;
DROP TABLE temp.temp_ranked_target_messages;
DROP TABLE temp.temp_ranked_source_messages;
DROP TABLE temp.temp_session_map;
DROP TABLE temp.temp_mcp_server_map;
DROP TABLE temp.temp_model_map;
DROP TABLE temp.temp_provider_map;
DROP TABLE temp.temp_history_models;
