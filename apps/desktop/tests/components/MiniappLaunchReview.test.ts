import { installTestMiniapps } from '@tests/utils/miniappHost';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import MiniappLaunchReview from '@/components/MiniappLaunchReview.vue';
import { setLocale } from '@/i18n';
import { validateMiniappInstallation } from '@/modules/miniapps/management.io';

import { installationFixture, revision } from '../fixtures/miniapps/fixtures';

installTestMiniapps();

enableAutoUnmount(afterEach);
beforeEach(() => setLocale('en-US'));
afterEach(() => setLocale('zh-CN'));
function request() {
    const source = installationFixture();
    const app = validateMiniappInstallation({
        ...source,
        record: {
            ...source.record,
            enabled: true,
            grants: { revision, permissions: ['storage:instance'] },
        },
    });
    return {
        app,
        target: {
            kind: 'miniapp.launch' as const,
            appId: app.record.appId,
            revisionId: revision,
            entryId: 'planner',
            mode: 'standalone_tool' as const,
            contributionId: 'open-planner',
        },
        invocation: {},
        missingPermissions: [],
        signal: new AbortController().signal,
    };
}
describe('given a search result needs parameters', () => {
    it('user given a replacement handoff when another review was edited then starts with only the replacement parameters', async () => {
        const wrapper = mount(MiniappLaunchReview, { props: { request: request() } });
        await wrapper.get('[aria-label="Arguments (JSON)"]').setValue('{"principal":99}');
        await wrapper.setProps({
            request: {
                ...request(),
                initialSelection: {
                    arguments: { principal: 2400 },
                    fixedBindings: { currency: 'USD' },
                },
            },
        });
        await wrapper.get('form').trigger('submit');
        expect(wrapper.emitted('resolve')?.[0]?.[0]).toMatchObject({
            arguments: { principal: 2400 },
            fixedBindings: { currency: 'USD' },
        });
    });
    it('user given explicit parameters from another surface when reviewing then sees those values and preserves fixed bindings', async () => {
        const wrapper = mount(MiniappLaunchReview, {
            props: {
                request: {
                    ...request(),
                    initialSelection: {
                        arguments: { principal: 1200 },
                        fixedBindings: { currency: 'CNY' },
                    },
                },
            },
        });
        expect(
            (wrapper.get('[aria-label="Arguments (JSON)"]').element as HTMLInputElement).value
        ).toBe('{"principal":1200}');
        await wrapper.get('form').trigger('submit');
        expect(wrapper.emitted('resolve')?.[0]?.[0]).toMatchObject({
            arguments: { principal: 1200 },
            fixedBindings: { currency: 'CNY' },
        });
    });
    it('user when entering the review from the keyboard can edit immediately and cancel with Escape', async () => {
        const wrapper = mount(MiniappLaunchReview, {
            props: { request: request() },
            attachTo: document.body,
        });
        await flushPromises();
        const input = wrapper.get('[aria-label="Arguments (JSON)"]');
        expect(document.activeElement).toBe(input.element);
        await input.trigger('keydown', { key: 'Escape' });
        expect(wrapper.emitted('resolve')).toEqual([[null]]);
    });
    it('user when entering valid arguments launches while preserving fixed fields separately', async () => {
        const wrapper = mount(MiniappLaunchReview, { props: { request: request() } });
        await wrapper.get('[aria-label="Arguments (JSON)"]').setValue('{"principal":100}');
        await wrapper.get('[aria-label="Fixed parameters (JSON)"]').setValue('{"currency":"CNY"}');
        await wrapper.get('form').trigger('submit');
        await flushPromises();
        expect(wrapper.emitted('resolve')?.[0]?.[0]).toEqual({
            arguments: { principal: 100 },
            fixedBindings: { currency: 'CNY' },
            conversationId: undefined,
        });
    });
    it('user when overriding fixed parameters retains the form and sees a validation error', async () => {
        const wrapper = mount(MiniappLaunchReview, { props: { request: request() } });
        await wrapper
            .get('[aria-label="Arguments (JSON)"]')
            .setValue('{"principal":100,"currency":"USD"}');
        await wrapper.get('[aria-label="Fixed parameters (JSON)"]').setValue('{"currency":"CNY"}');
        await wrapper.get('form').trigger('submit');
        await flushPromises();
        const retry = wrapper
            .get('[data-testid="miniapp-launch-review"]')
            .findAll('button')
            .find((button) => button.text().includes('Retry'));
        expect(retry?.attributes('data-action-state')).toBe('failed');
        expect(wrapper.emitted('resolve')).toBeUndefined();
    });
    it('user when pressing Escape closes the review without launching', async () => {
        const wrapper = mount(MiniappLaunchReview, { props: { request: request() } });
        await wrapper.get('form').trigger('keydown', { key: 'Escape' });
        expect(wrapper.emitted('resolve')).toEqual([[null]]);
    });
});
