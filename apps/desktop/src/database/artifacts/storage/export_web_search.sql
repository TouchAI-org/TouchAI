INSERT INTO settings SELECT * FROM imported.settings WHERE key = 'search_settings';
INSERT INTO built_in_tools SELECT * FROM imported.built_in_tools WHERE tool_id = 'web_search';
