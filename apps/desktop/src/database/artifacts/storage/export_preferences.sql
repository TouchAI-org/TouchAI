INSERT INTO settings SELECT * FROM imported.settings
WHERE key NOT IN ('browser_settings', 'search_settings') AND key NOT GLOB 'computer_use.*';
