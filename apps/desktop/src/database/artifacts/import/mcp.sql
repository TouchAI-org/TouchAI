INSERT INTO main.mcp_servers (
    name, transport_type, command, args, env, cwd, url, headers,
    enabled, tool_timeout, version, last_error, last_connected_at,
    created_at, updated_at
)
SELECT
    name, transport_type, command, args, env, cwd, url, headers,
    enabled, tool_timeout, version, last_error, last_connected_at,
    created_at, updated_at
FROM imported.mcp_servers
WHERE true
ON CONFLICT(name) DO UPDATE SET
    transport_type = excluded.transport_type,
    command = excluded.command,
    args = excluded.args,
    env = excluded.env,
    cwd = excluded.cwd,
    url = excluded.url,
    headers = excluded.headers,
    enabled = excluded.enabled,
    tool_timeout = excluded.tool_timeout,
    version = excluded.version,
    last_error = excluded.last_error,
    last_connected_at = excluded.last_connected_at,
    updated_at = excluded.updated_at;

INSERT INTO main.mcp_tools (
    server_id, name, description, input_schema, enabled, created_at, updated_at
)
SELECT
    target_servers.id,
    source_tools.name,
    source_tools.description,
    source_tools.input_schema,
    source_tools.enabled,
    source_tools.created_at,
    source_tools.updated_at
FROM imported.mcp_tools AS source_tools
INNER JOIN imported.mcp_servers AS source_servers
    ON source_servers.id = source_tools.server_id
INNER JOIN main.mcp_servers AS target_servers
    ON target_servers.name = source_servers.name
WHERE NOT EXISTS (
    SELECT 1
    FROM main.mcp_tools AS target_tools
    WHERE target_tools.server_id = target_servers.id
      AND target_tools.name = source_tools.name
);

UPDATE main.mcp_tools
SET (description, input_schema, enabled, updated_at) = (
    SELECT
        source_tools.description, source_tools.input_schema, source_tools.enabled,
        source_tools.updated_at
    FROM imported.mcp_tools AS source_tools
    INNER JOIN imported.mcp_servers AS source_servers
        ON source_servers.id = source_tools.server_id
    INNER JOIN main.mcp_servers AS target_servers
        ON target_servers.name = source_servers.name
    WHERE target_servers.id = main.mcp_tools.server_id
      AND source_tools.name = main.mcp_tools.name
)
WHERE EXISTS (
    SELECT 1
    FROM imported.mcp_tools AS source_tools
    INNER JOIN imported.mcp_servers AS source_servers
        ON source_servers.id = source_tools.server_id
    INNER JOIN main.mcp_servers AS target_servers
        ON target_servers.name = source_servers.name
    WHERE target_servers.id = main.mcp_tools.server_id
      AND source_tools.name = main.mcp_tools.name
);
