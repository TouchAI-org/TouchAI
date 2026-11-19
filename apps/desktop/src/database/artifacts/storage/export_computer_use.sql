INSERT INTO settings SELECT * FROM imported.settings WHERE key GLOB 'computer_use.*';
INSERT INTO built_in_tools SELECT * FROM imported.built_in_tools WHERE tool_id = 'computer_use';
