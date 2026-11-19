import { t } from '@/i18n';
import { open } from '@/platform/files/dialogs';
import { dataOperations } from '@/platform/native/dataOperations';
import { storage } from '@/platform/native/storage';
import { acquireStorageActivity } from '@/platform/native/storageActivity';
import { relaunch } from '@/platform/windows/process';

import type { StorageApi } from './storage/contracts';

export function createStorageWindow(input: Pick<StorageApi, 'cleanupSelected'>): StorageApi {
    return Object.freeze({
        observeOperation: dataOperations.observe,
        cancelOperation: dataOperations.cancel,
        acknowledgeOperation: dataOperations.acknowledge,
        getLocation: storage.getLocation,
        scheduleMove: storage.scheduleMove,
        cancelMove: storage.cancelMove,
        scan: storage.scan,
        listItems: storage.listItems,
        clearItems: storage.clearItems,
        cleanupSelected: input.cleanupSelected,
        acquireActivity: acquireStorageActivity,
        chooseDestination: () =>
            open({
                directory: true,
                multiple: false,
                title: t('settings.storage.location.choose'),
            }),
        relaunch,
    });
}
