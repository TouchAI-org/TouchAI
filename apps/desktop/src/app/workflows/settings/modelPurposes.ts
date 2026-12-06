import {
    type ModelPurpose,
    modelPurposes,
    type ModelPurposeSettings,
    readPurposeBinding,
} from '@/modules/models/public';
import {
    SettingsErrorCode,
    type SettingsSection,
    type SettingsService,
    SettingsServiceError,
} from '@/modules/settings';

const key = (purpose: ModelPurpose) => `model.purpose.${purpose}`;
const scalar = (value: unknown) =>
    typeof value === 'string' && readPurposeBinding(value) ? value : '';
export function createPurposeAvailability(service: SettingsService): ModelPurposeAvailability {
    return {
        observe(purpose, changed) {
            let active = true;
            let previous: boolean | undefined;
            const publish = () => {
                if (!active || !service.isReady()) return;
                const configured = Boolean(scalar(service.getSectionSnapshot(key(purpose))));
                if (configured === previous) return;
                previous = configured;
                changed(configured);
            };
            const stop = service.subscribe(publish);
            void service.initialize().then(publish, () => {});
            publish();
            return () => {
                active = false;
                stop();
            };
        },
    };
}
export function modelPurposeSections(): SettingsSection[] {
    return modelPurposes.map((purpose) => ({
        key: key(purpose),
        stateKey: `modelPurpose_${purpose}`,
        parse: scalar,
        serialize: scalar,
    }));
}
export function createModelPurposeSettings(service: SettingsService): ModelPurposeSettings {
    return Object.freeze<ModelPurposeSettings>({
        async read(purpose) {
            await service.initialize();
            return scalar(service.getSectionSnapshot(key(purpose)));
        },
        async write(purpose, value) {
            if (value && !readPurposeBinding(value)) throw new Error('INVALID_CONFIG');
            await service.initialize();
            const result = await service.mutate(key(purpose), value);
            if (result.status !== 'committed')
                throw new SettingsServiceError(
                    result.code ?? SettingsErrorCode.PersistenceFailed,
                    result.message
                );
        },
    });
}
import type { ModelPurposeAvailability } from '@/app/api/models/operations';
