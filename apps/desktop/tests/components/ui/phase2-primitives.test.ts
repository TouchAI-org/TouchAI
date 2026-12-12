// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { EmptyState } from '@components/ui/empty-state';
import { EntityToggleRow } from '@components/ui/entity-row';
import { FormField } from '@components/ui/form-field';
import { IconTile } from '@components/ui/icon-tile';
import { Input, SecretInput } from '@components/ui/input';
import { Keycap } from '@components/ui/keycap';
import { MiddleTruncate } from '@components/ui/middle-truncate';
import { ProgressBar } from '@components/ui/progress-bar';
import { Skeleton } from '@components/ui/skeleton';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@components/ui/table';
import { VisualChoiceGroup } from '@components/ui/visual-choice-group';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, ref } from 'vue';

import { useDelayedLoading } from '@/composables/useDelayedLoading';

enableAutoUnmount(afterEach);

describe('Phase 2 converged UI primitives', () => {
    it('user given a FormField with an invalid value when inspecting then sees Channel 2A icon tooltip trigger without a standalone error paragraph', () => {
        const wrapper = mount(FormField, {
            props: {
                label: 'Endpoint',
                htmlFor: 'endpoint',
                error: 'Invalid URL',
            },
            slots: {
                default: ({ invalid }: { invalid: boolean }) =>
                    `<input id="endpoint" data-invalid="${invalid}" />`,
            },
            attachTo: document.body,
        });

        const trigger = wrapper.get('[data-slot="field-error-trigger"]');
        expect(trigger.attributes('aria-label')).toBe('Invalid URL');
        expect(wrapper.findAll('p')).toHaveLength(0);
    });

    it('user given an invalid Input when inspecting then sees Channel 2A invalid hairline class and aria-invalid', () => {
        const wrapper = mount(Input, { props: { invalid: true } });
        expect(wrapper.get('input').attributes('aria-invalid')).toBe('true');
        expect(wrapper.get('input').classes()).toContain('t-field-invalid');
    });

    it('user given a SecretInput when toggling visibility then switches input type without root margin leak', async () => {
        const wrapper = mount(SecretInput, { props: { modelValue: 'sk-123' } });
        expect(wrapper.classes()).not.toContain('mt-1.5');
        expect(wrapper.get('input').attributes('type')).toBe('password');
        expect(wrapper.get('input').classes()).toContain('font-serif');

        await wrapper.get('button').trigger('click');
        expect(wrapper.get('input').attributes('type')).toBe('text');
    });

    it('user given a Keycap when reading a shortcut then sees monospace kbd styling', () => {
        const wrapper = mount(Keycap, { slots: { default: 'Ctrl' } });
        expect(wrapper.element.tagName).toBe('KBD');
        expect(wrapper.classes()).toContain('font-mono');
        expect(wrapper.text()).toBe('Ctrl');
    });

    it('user given a VisualChoiceGroup when selecting with click or keyboard then updates selection cleanly without bold shift', async () => {
        const wrapper = mount(VisualChoiceGroup, {
            props: {
                modelValue: 'a',
                ariaLabel: 'Strategy',
                options: [
                    { value: 'a', label: 'Auto', testId: 'opt-a' },
                    { value: 'b', label: 'Manual', testId: 'opt-b' },
                ],
            },
            attachTo: document.body,
        });

        expect(wrapper.classes()).toContain('bg-surface-track');
        // The tray carries no border of its own: a bordered tray inside a bordered card
        // would read as a second frame.
        expect(wrapper.classes()).not.toContain('hairline');
        const radios = wrapper.findAll('[role="radio"]');
        expect(radios).toHaveLength(2);
        expect(radios[0]!.classes()).not.toContain('aria-checked:font-bold');

        await wrapper.get('[data-testid="opt-b"]').trigger('click');
        expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['b']);
    });

    it('user given an EmptyState across types and sizes when rendered then sees matching semantic container and actions', () => {
        const wrapper = mount(EmptyState, {
            props: {
                title: 'Offline',
                description: 'Reconnect to continue',
                type: 'offline',
                size: 'inline',
            },
        });
        expect(wrapper.attributes('data-empty-type')).toBe('offline');
        expect(wrapper.attributes('data-empty-size')).toBe('inline');
        expect(wrapper.text()).toContain('Offline');
    });

    it('user given a ProgressBar when value exceeds bounds then clamps percentage cleanly', () => {
        const wrapper = mount(ProgressBar, {
            props: { value: 140, label: 'Upload', showPercentage: true },
        });
        expect(wrapper.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('100');
        expect(wrapper.text()).toContain('100%');
    });

    it('user given a MiddleTruncate path when rendered then preserves prefix and filename tail in sans font', () => {
        const wrapper = mount(MiddleTruncate, {
            props: { text: 'D:/very/long/project/path/settings.json', tailChars: 13 },
        });
        expect(wrapper.get('[data-slot="middle-truncate"]').classes()).toContain('font-sans');
        expect(wrapper.text()).toBe('D:/very/long/project/path/settings.json');
    });

    it('user given an EntityToggleRow when toggling switch then emits update without nested interactive buttons', async () => {
        const wrapper = mount(EntityToggleRow, {
            props: {
                title: 'Provider',
                description: 'Search engine',
                enabled: false,
                interactive: true,
            },
        });
        expect(wrapper.findAll('button button')).toHaveLength(0);
        await wrapper.get('[role="switch"]').trigger('click');
        expect(wrapper.emitted('update:enabled')?.[0]).toEqual([true]);
    });

    it('user given a Table and Skeleton when rendered then displays hairline structure and pulse placeholder', () => {
        const tableWrapper = mount({
            components: { Table, TableHeader, TableBody, TableRow, TableHead, TableCell },
            template: `
                <Table>
                    <TableHeader><TableRow><TableHead>Key</TableHead></TableRow></TableHeader>
                    <TableBody><TableRow><TableCell numeric>42</TableCell></TableRow></TableBody>
                </Table>
            `,
        });
        expect(tableWrapper.get('td').classes()).toContain('tabular-nums');
        expect(mount(Skeleton, { props: { shape: 'card' } }).classes()).toContain('t-status-pulse');
    });

    it('user given a fast load under 300ms when using useDelayedLoading then never sees a loading flash', () => {
        vi.useFakeTimers();
        try {
            const loading = ref(true);
            let visibleRef!: ReturnType<typeof useDelayedLoading>;
            const Harness = defineComponent({
                setup() {
                    visibleRef = useDelayedLoading(loading, 300, 500);
                    return () => null;
                },
            });
            const wrapper = mount(Harness);

            vi.advanceTimersByTime(200);
            expect(visibleRef.value).toBe(false);
            loading.value = false;
            vi.advanceTimersByTime(500);
            expect(visibleRef.value).toBe(false);

            // Slow load stays visible for minVisibleMs floor.
            loading.value = true;
            vi.advanceTimersByTime(300);
            expect(visibleRef.value).toBe(true);
            loading.value = false;
            vi.advanceTimersByTime(200);
            expect(visibleRef.value).toBe(true);
            vi.advanceTimersByTime(300);
            expect(visibleRef.value).toBe(false);

            wrapper.unmount();
        } finally {
            vi.useRealTimers();
        }
    });

    it('user given an IconTile across sizes, tones, and circle shape when rendered then sees matching semantic surface tokens', () => {
        const dangerTile = mount(IconTile, {
            props: { icon: 'x-circle', size: 'lg', tone: 'danger' },
        });
        expect(dangerTile.attributes('data-slot')).toBe('icon-tile');
        expect(dangerTile.classes()).toContain('size-12');
        expect(dangerTile.classes()).toContain('rounded-card');
        expect(dangerTile.classes()).toContain('bg-status-danger-surface');
        expect(dangerTile.classes()).toContain('text-status-danger');

        const circleTile = mount(IconTile, {
            props: { icon: 'refresh', size: 'sm', tone: 'muted', shape: 'circle' },
        });
        expect(circleTile.classes()).toContain('size-8');
        expect(circleTile.classes()).toContain('rounded-full');
    });
});
