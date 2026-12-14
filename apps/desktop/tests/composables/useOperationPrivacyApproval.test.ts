import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent } from 'vue';

import { privacyApiKey, type PrivacyOperationApproval } from '@/app/api/privacy';
import { assemblePrivacyWindow } from '@/app/composition/privacy';
import { useOperationPrivacyApproval } from '@/composables/useOperationPrivacyApproval';
import { setLocale } from '@/i18n';

import { createTestPrivacyApi } from '../utils/privacyApi';

const Harness = defineComponent({
    setup() {
        useOperationPrivacyApproval();
        return () => null;
    },
});
let wrapper: ReturnType<typeof mount> | undefined;
let owner: ReturnType<typeof assemblePrivacyWindow> | undefined;
afterEach(async () => {
    wrapper?.unmount();
    owner?.dispose();
    await flushPromises();
});

function fixture() {
    setLocale('zh-CN');
    owner = assemblePrivacyWindow(createTestPrivacyApi());
    wrapper = mount(Harness, { global: { provide: { [privacyApiKey as symbol]: owner.api } } });
    return owner.api;
}
const request: PrivacyOperationApproval = {
    purpose: 'image',
    recipient: 'https://provider.test',
    model: 'image-model',
    kinds: ['email'],
    inspection: 'complete',
};

describe('given a one-time original-image prompt approval', () => {
    it('user checks the recipient and risk then approves only that operation', async () => {
        const api = fixture();
        const result = api.requestOperationApproval(request, new AbortController().signal);
        await flushPromises();
        const dialog = new DOMWrapper(document.querySelector('[role="alertdialog"]')!);
        for (const value of [request.recipient, request.model, '生图', '邮箱', '仅允许本次'])
            expect(dialog.text()).toContain(value);
        await dialog
            .findAll('button')
            .find((button) => button.text() === '发送原文')!
            .trigger('click');
        await expect(result).resolves.toBe(true);
    });

    it('user cancels generation while deciding then the approval closes and cannot authorize a later operation', async () => {
        const api = fixture();
        const controller = new AbortController();
        const result = api.requestOperationApproval(request, controller.signal);
        const cancelled = expect(result).rejects.toMatchObject({ name: 'AbortError' });
        await flushPromises();
        controller.abort();
        await cancelled;
        await flushPromises();
        expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    });
});
