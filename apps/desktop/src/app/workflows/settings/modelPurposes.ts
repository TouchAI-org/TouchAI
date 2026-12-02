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
