import { config } from '@vue/test-utils';
import { vi } from 'vitest';

import { storageApiKey } from '@/app/api/settings/storage';
import { createStorageWindow } from '@/app/workflows/storage';
import { storage } from '@/platform/native/storage';

import { mockTauriCommand } from './tauri';

export function installStorageWindow() {
    mockTauriCommand('storage_clear_items', undefined);
    vi.stubGlobal(
        'ResizeObserver',
        class {
            constructor(private callback: ResizeObserverCallback) {}
            observe(target: HTMLElement) {
                const height = target.classList.contains('max-h-56') ? 224 : 40;
                queueMicrotask(() =>
                    this.callback(
                        [
                            {
                                target,
                                contentRect: { height, width: 480 },
                                borderBoxSize: [{ blockSize: height, inlineSize: 480 }],
                            } as unknown as ResizeObserverEntry,
                        ],
                        this as unknown as ResizeObserver
                    )
                );
            }
            unobserve() {}
            disconnect() {}
        }
    );
    if (!HTMLElement.prototype.scrollTo) {
        HTMLElement.prototype.scrollTo = function (options?: ScrollToOptions | number) {
            this.scrollTop = typeof options === 'number' ? options : (options?.top ?? 0);
            this.dispatchEvent(new Event('scroll'));
        };
    }
    Reflect.set(config.global.provide, storageApiKey, createStorageWindow(storage));
}
