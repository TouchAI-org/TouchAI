<!--
  SITE: scene 04's approval card is the desktop app's own AskUserApproval (vendored from pr-920, e62eb2b9),
  inside the same composer-overlay > ask-user-panel wrappers SearchView and AskUserPanel give it.
  The request is what createBashApprovalRequest (modules/tools/builtin/bash/create.io.ts) builds for Zsh on macOS.
-->
<template>
    <div class="composer-overlay" data-in-flow>
        <div data-testid="ask-user-panel" class="ask-user-panel w-full overflow-hidden">
            <AskUserApproval :request="request" request-id="scene-approval" :created-at="createdAt" :armed="true" />
        </div>
    </div>
</template>

<script setup lang="ts">
    import './ssr-shim';

    import { setSiteLocale, t, tt } from '@/i18n';
    import AskUserApproval from '@/views/SearchView/components/AskUser/AskUserApproval.vue';

    const props = withDefaults(defineProps<{ lang?: 'zh' | 'en' }>(), { lang: 'zh' });
    setSiteLocale(props.lang === 'en' ? 'en-US' : 'zh-CN');
    const en = props.lang === 'en';
    const request = {
        title: tt('命令执行确认'),
        description: en
            ? 'Move 23 screenshots into year-month folders under ~/Desktop/Screenshots.'
            : '把 23 张截图按年月移进 ~/Desktop/截图 下的子文件夹。',
        command: en
            ? 'Zsh\nmkdir -p ~/Desktop/Screenshots/2026-11 && mv ~/Desktop/Screenshot\\ 2026-11-*.png ~/Desktop/Screenshots/2026-11/\n~/Desktop'
            : 'Zsh\nmkdir -p ~/Desktop/截图/2026-11 && mv ~/Desktop/截屏2026-11-*.png ~/Desktop/截图/2026-11/\n~/Desktop',
        riskLabel: '',
        reason: t('builtInTools.bash.shellApproval', { shell: 'Zsh' }),
        commandLabel: '',
        approveLabel: t('conversation.approval.approve'),
        rejectLabel: t('conversation.approval.reject'),
        enterHint: 'Enter',
        escHint: 'Esc',
        keyboardApproveDelayMs: 450,
    } as never;
    const createdAt = Date.now() - 4000;
</script>
