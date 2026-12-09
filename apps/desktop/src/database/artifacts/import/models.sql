UPDATE main.models
SET is_default = 0;

DELETE FROM main.llm_metadata_aliases;
DELETE FROM main.llm_metadata;

-- Provider and model ids are local rowids, so full import matches them by
-- stable identity instead of copying source ids into the target database.
INSERT INTO main.providers (
    name, driver, api_endpoint, api_key, config_json, logo,
    enabled, is_builtin, created_at, updated_at
)
SELECT
    source.name, source.driver, source.api_endpoint, source.api_key,
    source.config_json, source.logo, source.enabled, source.is_builtin,
    source.created_at, source.updated_at
FROM imported.providers AS source
WHERE NOT EXISTS (
    SELECT 1
    FROM main.providers AS target
    WHERE target.name = source.name
      AND target.driver = source.driver
);

UPDATE main.providers
SET (api_endpoint, api_key, config_json, logo, enabled, is_builtin, updated_at) = (
    SELECT
        source.api_endpoint, source.api_key, source.config_json, source.logo,
        source.enabled, source.is_builtin, source.updated_at
    FROM imported.providers AS source
    WHERE source.name = main.providers.name AND source.driver = main.providers.driver
)
WHERE EXISTS (
    SELECT 1
    FROM imported.providers AS source
    WHERE source.name = main.providers.name AND source.driver = main.providers.driver
);

INSERT INTO main.models (
    provider_id, name, model_id, is_default, last_used_at,
    attachment, modalities, open_weights, reasoning, reasoning_options, release_date,
    temperature, tool_call, knowledge, context_limit, output_limit,
    is_custom_metadata, upstream_metadata, created_at, updated_at
)
SELECT
    target_providers.id,
    source.name,
    source.model_id,
    source.is_default,
    source.last_used_at,
    source.attachment,
    source.modalities,
    source.open_weights,
    source.reasoning,
    source.reasoning_options,
    source.release_date,
    source.temperature,
    source.tool_call,
    source.knowledge,
    source.context_limit,
    source.output_limit,
    source.is_custom_metadata,
    source.upstream_metadata,
    source.created_at,
    source.updated_at
FROM imported.models AS source
INNER JOIN imported.providers AS source_providers
    ON source_providers.id = source.provider_id
INNER JOIN main.providers AS target_providers
    ON target_providers.name = source_providers.name
   AND target_providers.driver = source_providers.driver
WHERE NOT EXISTS (
    SELECT 1
    FROM main.models AS target
    WHERE target.provider_id = target_providers.id
      AND target.model_id = source.model_id
);

UPDATE main.models
SET (name, is_default, last_used_at, attachment, modalities, open_weights, reasoning, reasoning_options,
     release_date, temperature, tool_call, knowledge, context_limit, output_limit,
     is_custom_metadata, upstream_metadata, updated_at) = (
    SELECT
        source.name, source.is_default, source.last_used_at, source.attachment,
        source.modalities, source.open_weights, source.reasoning, source.reasoning_options, source.release_date,
        source.temperature, source.tool_call, source.knowledge, source.context_limit,
        source.output_limit, source.is_custom_metadata, source.upstream_metadata, source.updated_at
    FROM imported.models AS source
    INNER JOIN imported.providers AS source_providers
        ON source_providers.id = source.provider_id
    INNER JOIN main.providers AS target_providers
        ON target_providers.name = source_providers.name
       AND target_providers.driver = source_providers.driver
    WHERE target_providers.id = main.models.provider_id
      AND source.model_id = main.models.model_id
)
WHERE EXISTS (
    SELECT 1
    FROM imported.models AS source
    INNER JOIN imported.providers AS source_providers
        ON source_providers.id = source.provider_id
    INNER JOIN main.providers AS target_providers
        ON target_providers.name = source_providers.name
       AND target_providers.driver = source_providers.driver
    WHERE target_providers.id = main.models.provider_id
      AND source.model_id = main.models.model_id
);

INSERT INTO main.llm_metadata (
    model_id, name, model_type, attachment, modalities, open_weights, reasoning, reasoning_options,
    release_date, temperature, tool_call, knowledge, [limit],
    input_cost_per_million, output_cost_per_million, cache_read_cost_per_million,
    cache_write_cost_per_million, reasoning_cost_per_million, cost_currency, cost_tiers,
    created_at, updated_at
)
SELECT
    model_id, name, model_type, attachment, modalities, open_weights, reasoning, reasoning_options,
    release_date, temperature, tool_call, knowledge, [limit],
    input_cost_per_million, output_cost_per_million, cache_read_cost_per_million,
    cache_write_cost_per_million, reasoning_cost_per_million, cost_currency, cost_tiers,
    created_at, updated_at
FROM imported.llm_metadata;

INSERT INTO main.llm_metadata_aliases (alias, model_id)
SELECT
    alias, model_id
FROM imported.llm_metadata_aliases;
