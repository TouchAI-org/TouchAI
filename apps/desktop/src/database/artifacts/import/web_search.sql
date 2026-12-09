DELETE FROM main.settings WHERE key = 'search_settings';
INSERT INTO main.settings (key, value, created_at, updated_at)
SELECT key, value, created_at, updated_at FROM imported.settings WHERE key = 'search_settings';
INSERT INTO main.built_in_tools (
    tool_id, display_name, description, enabled, risk_level, config_json,
    last_used_at, created_at, updated_at
)
SELECT tool_id, display_name, description, enabled, risk_level, config_json,
    last_used_at, created_at, updated_at
FROM imported.built_in_tools WHERE tool_id = 'web_search'
ON CONFLICT(tool_id) DO UPDATE SET
    display_name = excluded.display_name,
    description = excluded.description,
    enabled = excluded.enabled,
    risk_level = excluded.risk_level,
    config_json = excluded.config_json,
    last_used_at = excluded.last_used_at,
    updated_at = excluded.updated_at;
