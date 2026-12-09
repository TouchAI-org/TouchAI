INSERT INTO main.providers (name, driver, api_endpoint, logo, enabled)
SELECT source.name, source.driver, '', '', 0
FROM imported.providers AS source
WHERE source.id IN (
    SELECT json_extract(chain.value, '$.providerId')
    FROM imported.built_in_tools AS tools, json_each(tools.config_json, '$.chain') AS chain
    WHERE tools.tool_id = 'upgrade_model'
) AND NOT EXISTS (
    SELECT 1 FROM main.providers AS target
    WHERE target.name = source.name AND target.driver = source.driver
);

INSERT INTO main.built_in_tools (
    tool_id, display_name, description, enabled, risk_level, config_json,
    last_used_at, created_at, updated_at
)
SELECT
    tools.tool_id, tools.display_name, tools.description, tools.enabled, tools.risk_level,
    CASE
        WHEN tools.tool_id = 'upgrade_model'
         AND json_type(tools.config_json, '$.chain') = 'array'
        THEN json_set(tools.config_json, '$.chain', json((
            SELECT json_group_array(json(mapped.entry) ORDER BY mapped.chain_key)
            FROM (
                SELECT json_set(chain.value, '$.providerId', target.id) AS entry,
                       chain.key AS chain_key
                FROM json_each(tools.config_json, '$.chain') AS chain
                INNER JOIN imported.providers AS source
                    ON source.id = json_extract(chain.value, '$.providerId')
                INNER JOIN main.providers AS target
                    ON target.name = source.name AND target.driver = source.driver
            ) AS mapped
        )))
        ELSE tools.config_json
    END,
    tools.last_used_at, tools.created_at, tools.updated_at
FROM imported.built_in_tools AS tools
WHERE tools.tool_id NOT IN ('browser', 'web_search', 'computer_use')
ON CONFLICT(tool_id) DO UPDATE SET
    display_name = excluded.display_name,
    description = excluded.description,
    enabled = excluded.enabled,
    risk_level = excluded.risk_level,
    config_json = excluded.config_json,
    last_used_at = excluded.last_used_at,
    updated_at = excluded.updated_at;
