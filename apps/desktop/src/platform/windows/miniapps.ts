import { createWindowEvent } from './events';

export const miniappConfigurationChanged = createWindowEvent<{
    nonce: string;
    schemaDigest: string;
    generation: number;
}>('miniapp-configuration-changed');
