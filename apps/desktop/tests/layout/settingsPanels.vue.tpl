<script setup>
    import { provide, ref } from 'vue';
    import { privacyApiKey, DEFAULT_PRIVACY_FILTER_SETTINGS } from '../../src/app/api/privacy';
    import { setLocale } from '../../src/i18n';
    import NavigationSidebar from '../../src/views/SettingsView/components/NavigationSidebar.vue';
    import ProviderList from '../../src/views/SettingsView/components/AiServices/components/ProviderList.vue';
    import UsageRanking from '../../src/views/SettingsView/components/Usage/components/UsageRanking.vue';

    setLocale('zh-CN');
    provide(privacyApiKey, {
        getPrivacyFilterSettings: () => DEFAULT_PRIVACY_FILTER_SETTINGS,
        getPrivacyFilterModelId: () => '',
        getPrivacyFilterFailureAction: () => 'fallback-rules',
        getReviewSnapshot: () => ({ generation: 0, annotations: [] }),
        subscribeSettings: () => () => {},
        subscribeReview: () => () => {},
    });
    const active = ref('general');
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
    </div>
</template>
