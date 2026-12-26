import { inject, type InjectionKey } from 'vue';

import type { MiniappWindowApi } from '@/app/workflows/miniapps/contracts';

export { AppEvent } from '../windows/eventContracts';
export type {
    MiniappLaunchReview,
    MiniappLaunchSelection,
} from '@/app/workflows/miniapps/contracts';
export * from '@/modules/miniapps/public';

export const miniappsApiKey: InjectionKey<MiniappWindowApi> = Symbol('touchai.miniapps');

export function useMiniappsApi(): MiniappWindowApi {
    const api = inject(miniappsApiKey);
    if (!api) throw new Error('MINIAPP_HOST_UNAVAILABLE');
    return api;
}
