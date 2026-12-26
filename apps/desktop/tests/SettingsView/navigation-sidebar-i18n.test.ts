import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale } from '@/i18n';
import NavigationSidebar from '@/views/SettingsView/components/NavigationSidebar.vue';
import {
    flattenSettingsNavigation,
    getSettingsNavigationItem,
    settingsNavigationGroups,
} from '@/views/SettingsView/settingsNavigation';

import { useTestPrivacyApi } from '../utils/privacyApi';

useTestPrivacyApi();

vi.mock('@components/AppIcon.vue', () => ({
    default: {
        name: 'AppIcon',
        props: ['name'],
        template: '<span data-testid="app-icon" />',
    },
}));

describe('user navigates the settings sections', () => {
    beforeEach(() => {
        setLocale('zh-CN');
    });

    it('user sees icon-only navigation titles', () => {
        setLocale('en-US');

        const wrapper = mount(NavigationSidebar, {
            props: {
                activeSection: 'general',
            },
        });

        expect(
            wrapper.get('[data-testid="settings-nav-general"]').attributes('aria-description')
        ).toBe('General');
        expect(
            wrapper.get('[data-testid="settings-nav-shortcuts"]').attributes('aria-description')
        ).toBe('Shortcuts');
        expect(
            wrapper.get('[data-testid="settings-nav-ai-services"]').attributes('aria-description')
        ).toBe('Providers and models');
        expect(
            wrapper
                .get('[data-testid="settings-nav-built-in-tools"]')
                .attributes('aria-description')
        ).toBe('Built-in tools');
        expect(
            wrapper.get('[data-testid="settings-nav-miniapps"]').attributes('aria-description')
        ).toBe('Miniapps');
        expect(
            wrapper.get('[data-testid="settings-nav-search"]').attributes('aria-description')
        ).toBe('Search');
        expect(
            wrapper.get('[data-testid="settings-nav-browser"]').attributes('aria-description')
        ).toBe('Browser Control');
        expect(
            wrapper.get('[data-testid="settings-nav-mcp-tools"]').attributes('aria-description')
        ).toBe('MCP tools');
        expect(
            wrapper
                .get('[data-testid="settings-nav-privacy-filter"]')
                .attributes('aria-description')
        ).toBe('Privacy protection');
        expect(
            wrapper
                .get('[data-testid="settings-nav-data-management"]')
                .attributes('aria-description')
        ).toBe('Data & storage');
        expect(wrapper.find('[data-testid="settings-nav-about"]').exists()).toBe(false);
    });

    it('user keeps navigation labels and descriptions reactive to locale changes', () => {
        setLocale('en-US');

        expect(settingsNavigationGroups[0]?.label).toBe('Basics');
        expect(flattenSettingsNavigation().map((item) => item.label)).toEqual([
            'General',
            'Shortcuts',
            'Providers and models',
            'Usage',
            'Built-in tools',
            'Search',
            'Browser Control',
            'Miniapps',
            'Computer control',
            'Skills',
            'MCP tools',
            'Privacy protection',
            'Data & storage',
        ]);
        expect(getSettingsNavigationItem('mcp-tools')?.description).toBe(
            'External MCP servers and tool call logs'
        );
        expect(getSettingsNavigationItem('miniapps')?.description).toBe(
            'Local packages and declarations'
        );
        expect(getSettingsNavigationItem('data-management')?.description).toBe(
            'Local data, backup, diagnostics, and analytics'
        );

        setLocale('zh-CN');

        expect(settingsNavigationGroups[0]?.label).toBe('基础体验');
        expect(getSettingsNavigationItem('computer-use')?.label).toBe('电脑控制');
        expect(getSettingsNavigationItem('mcp-tools')?.description).toBe(
            '外部 MCP 服务器与工具调用日志'
        );
    });
});
