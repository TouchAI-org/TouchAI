<script setup>
    import { ref } from 'vue';
    import { setLocale } from '../../src/i18n';
    import NavigationSidebar from '../../src/views/SettingsView/components/NavigationSidebar.vue';
    import ProviderList from '../../src/views/SettingsView/components/AiServices/components/ProviderList.vue';
    import UsageRanking from '../../src/views/SettingsView/components/Usage/components/UsageRanking.vue';
    import SkillsPanel from '../../src/views/SettingsView/components/Skills/SkillsPanel.vue';
    import SectionTabs from '../../src/views/SettingsView/components/SectionTabs.vue';
    import BuiltInToolList from '../../src/views/SettingsView/components/BuiltInTools/components/BuiltInToolList.vue';
    import ToolLogFilters from '../../src/views/SettingsView/components/common/ToolLogFilters.vue';
    import ModelGroup from '../../src/views/SettingsView/components/AiServices/components/ModelGroup.vue';
    import WebSearchSourcesCard from '../../src/views/SearchView/components/ConversationPanel/components/WebSearchSourcesCard.vue';

    setLocale('zh-CN');

    const active = ref('general');
    const mode = ref('providers');
    const overflowing = ref(true);
    const logStatus = ref('all');
    const logQuery = ref('');
    const tab = ref('config');
    window.settingsFixture = { mode, overflowing };
    const selected = ref(1);
    const providers = Array.from({ length: 16 }, (_, index) => ({
        id: index + 1,
        name: index === 0 ? 'OpenAI' : `Provider ${index + 1}`,
        driver: 'openai-compatible',
        api_endpoint: 'https://example.invalid',
        api_key: '',
        logo: '',
        is_builtin: 0,
        enabled: 0,
    }));
    const rows = [{ id: 1, name: 'Example', tokens: 12000, costMicros: 0, requests: 2 }];
</script>

<template>
    <div class="flex h-screen bg-search-surface font-serif" data-testid="settings-window-shell">
        <NavigationSidebar :active-section="active" @navigate="active = $event" />
        <SkillsPanel v-if="mode === 'skills'" class="min-w-0 flex-1" />
        <template v-else-if="mode === 'tools'">
            <aside class="settings-side-panel w-64" data-testid="tools-sidebar">
                <BuiltInToolList
                    :tools="
                        providers.map((p) => ({
                            ...p,
                            tool_id: `tool-${p.id}`,
                            display_name: p.name,
                            description: 'Tool description',
                        }))
                    "
                    :selected-tool-id="null"
                />
            </aside>
            <main
                class="flex min-w-0 flex-1 flex-col bg-settings-surface"
                data-testid="tool-details"
            >
                <SectionTabs
                    v-model="tab"
                    :tabs="[
                        { value: 'config', label: '配置' },
                        { value: 'logs', label: '调用日志' },
                    ]"
                />
                <div class="settings-scrollbar min-h-0 flex-1 overflow-y-auto">
                    <div class="settings-page-wide">
                        <ToolLogFilters
                            v-model:status="logStatus"
                            v-model:query="logQuery"
                            approvals
                        />
                        <div
                            v-for="i in overflowing ? 20 : 1"
                            :key="i"
                            class="mb-3 h-16 rounded-card bg-surface-sunken"
                            data-content-row
                        />
                        <ModelGroup
                            :group="{ groupKey: 'test', groupName: 'Example', models: [] }"
                            :default-model-id="null"
                        />
                    </div>
                </div>
            </main>
        </template>
        <main
            v-else-if="mode === 'badge'"
            class="min-w-0 flex-1 space-y-6 bg-search-surface p-6"
            data-testid="badge-examples"
        >
            <WebSearchSourcesCard
                v-for="(summary, i) in ['简短搜索', '很长的搜索内容'.repeat(60)]"
                :key="i"
                :data-case="i ? 'long' : 'short'"
                :sources="[]"
                verb-text="已搜索"
                :summary-text="summary"
                duration-text="3s"
                provider-name="AnySearch"
            />
        </main>
        <template v-else>
            <ProviderList
                :providers="providers"
                :selected-provider-id="selected"
                :default-model-provider-ids="new Set()"
                @select="selected = $event"
            />
            <main class="settings-section-stack min-w-0 flex-1 overflow-auto bg-surface-raised p-6">
                <UsageRanking title="模型排行" :items="rows" metric="tokens" />
                <UsageRanking title="会话排行" :items="rows" metric="tokens" />
            </main>
        </template>
    </div>
</template>
