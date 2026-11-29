DELETE FROM main.settings
WHERE key NOT IN ('analytics.state.v1', 'browser_settings', 'search_settings')
AND key NOT GLOB 'computer_use.*';
INSERT INTO main.settings (key, value, created_at, updated_at)
SELECT key, value, created_at, updated_at
FROM imported.settings
WHERE key NOT IN ('analytics.state.v1', 'browser_settings', 'search_settings')
AND key NOT GLOB 'computer_use.*';
