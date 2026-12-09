INSERT INTO settings SELECT * FROM imported.settings WHERE key = 'browser_settings';
INSERT INTO built_in_tools SELECT * FROM imported.built_in_tools WHERE tool_id = 'browser';
