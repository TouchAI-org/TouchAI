import {
    getMagpieApiTargets,
    getProviderApiTargets,
    getProviderDriverDefinition as readDriverDefinition,
    getProviderDriverDefinitions as readDriverDefinitions,
    parseProviderConfigJson,
    type ProviderDriverDefinition,
} from '@touchai/models/catalog';
import type { LanguageProviderDriver, ProviderDriver } from '@touchai/models/contracts';

import { tt } from '@/i18n';
import { type Provider, resolveProviderAdapter } from '@/modules/models/public';

export {
    getModelTypes,
    type ModelType,
    modelTypes,
    type ModelTypeSource,
} from '@/modules/models/public';
export {
    isLanguageProviderDriver as isProviderDriver,
    parseModelModalities,
    parseLanguageProviderDriver as parseProviderDriver,
    supportsImageModality,
} from '@touchai/models/catalog';
export type {
    ProviderApiTargets,
    LanguageProviderDriver as ProviderDriver,
} from '@touchai/models/contracts';

function localizeDriver<D extends ProviderDriver>(
    definition: ProviderDriverDefinition<D>
): ProviderDriverDefinition<D> {
    return { ...definition, label: tt(definition.label) };
}

export function getProviderDriverDefinition(driver: ProviderDriver): ProviderDriverDefinition {
    return localizeDriver(readDriverDefinition(driver));
}

export function getProviderDriverDefinitions(): ProviderDriverDefinition<LanguageProviderDriver>[] {
    return readDriverDefinitions().map(localizeDriver);
}

export function getConfigurableProviderDrivers(): ProviderDriverDefinition[] {
    return readDriverDefinitions({ includeOperations: true }).map(localizeDriver);
}

export const providerDriverDefinitions: ProviderDriverDefinition[] = new Proxy([], {
    get(_target, property) {
        const definitions = getProviderDriverDefinitions();
        const value = Reflect.get(definitions, property);
        return typeof value === 'function' ? value.bind(definitions) : value;
    },
    has(_target, property) {
        return property in getProviderDriverDefinitions();
    },
});

/** Preview shares the driver's neutral URL policy without creating a connection. */
export function previewProviderEndpoints(
    driver: ProviderDriver,
    endpoint: string,
    configJson?: string | null,
    identity?: Pick<Provider, 'name' | 'is_builtin'>
) {
    const format = parseProviderConfigJson(configJson).reasoning?.format;
    return identity && resolveProviderAdapter({ ...identity, driver }) === 'magpie'
        ? getMagpieApiTargets(endpoint, format)
        : getProviderApiTargets(driver, endpoint, format);
}
