INSERT INTO built_in_tools SELECT * FROM imported.built_in_tools
WHERE tool_id NOT IN ('browser', 'web_search', 'computer_use');
INSERT INTO providers (id, name, driver, api_endpoint, logo, enabled)
SELECT id, name, driver, '', '', 0 FROM imported.providers
WHERE id IN (
    SELECT json_extract(chain.value, '$.providerId')
    FROM imported.built_in_tools AS tools, json_each(tools.config_json, '$.chain') AS chain
    WHERE tools.tool_id = 'upgrade_model'
) AND id NOT IN (SELECT id FROM providers);
