import { createApp, h, ref } from 'vue';

import ConfirmDialog from '@/components/ConfirmDialog.vue';
import StatusDialog from '@/components/StatusDialog.vue';

export function mountDialog(kind: 'status' | 'confirmation', message: string) {
    const root = document.createElement('div');
    document.body.append(root);
    createApp({
        setup() {
            const open = ref(true);
            const close = () => {
                open.value = false;
            };
            return () =>
                kind === 'status'
                    ? h(StatusDialog, {
                          open: open.value,
                          title: 'Storage',
                          message,
                          status: 'error',
                          dismissible: true,
                          actionLabel: 'Refresh',
                          cancelLabel: 'Close',
                          onCancel: close,
                          onDismiss: close,
                      })
                    : h(ConfirmDialog, {
                          open: open.value,
                          title: 'Storage',
                          message,
                          type: 'danger',
                          cancelText: 'Cancel',
                          confirmText: 'Delete',
                          onCancel: close,
                      });
        },
    }).mount(root);
}
