import type { Provider } from './administration';
import type { ConnectionProfile } from './contracts';

export function resolveProviderAdapter(
    provider: Pick<Provider, 'driver' | 'name' | 'is_builtin'>
): ConnectionProfile['providerAdapter'] {
    return provider.is_builtin === 1 &&
        provider.name === 'Magpie' &&
        provider.driver === 'openai-compatible'
        ? 'magpie'
        : undefined;
}
