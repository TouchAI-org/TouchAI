// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { Sonner } from '@components/ui/sonner';
import { hasSonnerHost } from '@components/ui/sonner/hostRegistry';
import ToastMessage from '@components/ui/sonner/ToastMessage.vue';
import { createApp, markRaw } from 'vue';
import { toast } from 'vue-sonner';

import { t } from '@/i18n';
import { mapErrorToUserCategory } from '@/i18n/errorCategory';
import { type UserErrorCategory } from '@/utils/errorCategory';

export type AlertId = string | number;

const messageComponent = markRaw(ToastMessage);
let fallbackHostMounted = false;

function ensureSonnerHost(): void {
    if (hasSonnerHost() || fallbackHostMounted || typeof document === 'undefined') {
        return;
    }

    const container = document.createElement('div');
    container.id = 'alert-container';
    document.body.appendChild(container);
    createApp(Sonner).mount(container);
    fallbackHostMounted = true;
}

function emitToast(
    type: 'success' | 'error' | 'warning' | 'info' | 'loading',
    message: string,
    duration = 3000
): AlertId {
    ensureSonnerHost();
    const options = { duration, componentProps: { message } };
    switch (type) {
        case 'success':
            return toast.success(messageComponent, options);
        case 'error':
            return toast.error(messageComponent, options);
        case 'warning':
            return toast.warning(messageComponent, options);
        case 'loading':
            return toast.loading(messageComponent, {
                duration: Infinity,
                componentProps: { message },
            });
        default:
            return toast.info(messageComponent, options);
    }
}

export const useAlert = () => {
    return {
        success: (message: string, duration?: number) => emitToast('success', message, duration),
        error: (message: string, duration?: number) => emitToast('error', message, duration),
        warning: (message: string, duration?: number) => emitToast('warning', message, duration),
        info: (message: string, duration?: number) => emitToast('info', message, duration),
        loading: (message: string) => emitToast('loading', message),
        undo: (
            message: string,
            onUndo: () => void,
            duration = 5000,
            actionLabel = t('common.undo')
        ): AlertId => {
            ensureSonnerHost();
            const id = `undo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            return toast.message(messageComponent, {
                id,
                duration,
                componentProps: {
                    message,
                    toastId: id,
                    actionLabel,
                    onAction: onUndo,
                    countdownMs: duration,
                },
            });
        },
        errorFrom: (
            err: unknown,
            overrides?: Partial<Record<UserErrorCategory, string>>,
            duration = 4000
        ): AlertId => {
            const { message } = mapErrorToUserCategory(err, overrides);
            return emitToast('error', message, duration);
        },
        dismiss: (id?: AlertId) => toast.dismiss(id),
    };
};
