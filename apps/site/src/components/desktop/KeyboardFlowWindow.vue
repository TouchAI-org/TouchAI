<!--
  SITE: scene 06 "全键盘操作". A SearchView laid out the way apps/desktop/src/views/SearchView/index.vue
  (pr-920, e62eb2b9) lays it out, built from the desktop app's own components (vendored under
  src/vendor/desktop). Every state the scroll can reach is rendered once; src/scripts/home.ts switches them
  with data-kb-* attributes on the root. The window is drawn at the app's real size (750px wide) and scaled.
-->
<template>
    <div class="tai-ui kbw" data-kb-beat="0" data-kb-pop="none" data-kb-hl="-1">
        <div class="kbw-scale">
            <!-- Fresh window: no session, so pickers render in the #results slot under the bar
                 (SearchView floatingPicker = false). -->
            <div
                data-testid="search-view-card"
                data-kb-window="fresh"
                class="kbw-win t-window-arrival search-view-container search-view-surface-card relative flex h-full min-h-0 w-full flex-col items-center overflow-hidden border-0 font-serif search-surface-elevated justify-start"
            >
                <div class="relative flex min-h-0 w-full flex-col">
                    <div class="relative flex w-full flex-col shrink-0">
                        <MockSearchBar :file="file" :skill="skill">
                            <template #results>
                                <div class="flex min-h-0 flex-1 flex-col justify-end" data-kb-results>
                                    <div class="quick-search-handoff-slot flex min-h-0 flex-1 flex-col">
                                        <div
                                            data-testid="quick-search-handoff-shell"
                                            data-kb-shell="file"
                                            class="quick-search-handoff-shell w-full flex-1"
                                        >
                                            <div class="quick-search-handoff-shell__content flex min-h-0 flex-col justify-end overflow-hidden">
                                                <MockFilePicker
                                                    v-for="hl in [-1, 0]"
                                                    :key="hl"
                                                    :data-kb-variant="hl"
                                                    :query="query"
                                                    :files="files"
                                                    :highlighted-index="hl"
                                                    :columns="6"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                    <div data-kb-shell="skill">
                                        <SkillPickerPanel
                                            v-for="hl in [-1, 0]"
                                            :key="hl"
                                            :data-kb-variant="hl"
                                            :picker="{ ...skillPicker, highlightedIndex: hl }"
                                        />
                                    </div>
                                </div>
                            </template>
                        </MockSearchBar>
                    </div>
                </div>
            </div>

            <!-- After Enter the window becomes a conversation; the approval floats in the composer overlay. -->
            <div
                data-testid="search-view-card"
                data-kb-window="convo"
                class="kbw-win kbw-win--convo search-view-container search-view-surface-card relative flex h-full min-h-0 w-full flex-col items-center overflow-hidden border-0 font-serif search-surface-elevated justify-end"
            >
                <div class="relative flex min-h-0 w-full flex-col h-full flex-1">
                    <div data-testid="conversation-panel-host" class="relative isolate min-h-0 w-full flex-1 overflow-hidden">
                        <div data-slot="reading-frame" class="relative h-full min-h-0 w-full" style="--column-width: 880px; --default-column-width: 880px">
                            <div class="reading-viewport bg-search-surface pt-14 pb-10 h-full overflow-hidden kbw-reading">
                                <div class="mx-auto flow-root min-h-0 w-full max-w-(--column-width)">
                                    <div class="flow-root pb-4" data-message-id="user-1">
                                        <UserMessage :message="userMessage" />
                                    </div>
                                    <div class="flow-root pb-4" data-message-id="assistant-1" data-kb-answer>
                                        <!-- AssistantMessagePart's wrapper around MarkdownContent; the paragraph is the
                                             markup markstream-vue renders for one paragraph node. -->
                                        <div class="flex justify-start">
                                            <div class="w-full break-words">
                                                <div class="text-reading leading-[1.8]">
                                                    <div class="assistant-message-parts">
                                                        <div class="touchai-markdown touchai-markdown--default select-text" translate="no">
                                                            <div class="markstream-vue">
                                                                <p class="paragraph-node">{{ answer }}</p>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="relative flex w-full flex-col shrink-0">
                        <MockSearchBar conversation />
                        <div class="composer-overlay" data-kb-approval>
                            <div data-testid="ask-user-panel" class="ask-user-panel w-full overflow-hidden">
                                <AskUserApproval
                                    :request="approval"
                                    request-id="kb-approval"
                                    :created-at="createdAt"
                                    :armed="true"
                                />
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
    import './ssr-shim';

    import { setSiteLocale, t, tt } from '@/i18n';
    import AskUserApproval from '@/views/SearchView/components/AskUser/AskUserApproval.vue';
    import UserMessage from '@/views/SearchView/components/ConversationPanel/components/UserMessage.vue';
    import SkillPickerPanel from '@/views/SearchView/components/SearchBar/SkillPickerPanel.vue';

    import MockFilePicker from './MockFilePicker.vue';
    import MockSearchBar from './MockSearchBar.vue';

    const props = withDefaults(defineProps<{ lang?: 'zh' | 'en' }>(), { lang: 'zh' });
    // The app's strings come from its own dictionaries (zh-CN / en-US); set before any child renders.
    setSiteLocale(props.lang === 'en' ? 'en-US' : 'zh-CN');
    const en = props.lang === 'en';
    // Sample data (not from the app): a quarterly report, its folder and a pptx skill.
    const fileName = en ? 'Q3 Report-Final.xlsx' : '季度汇报-终稿.xlsx';
    const dir = en ? 'D:\\Work\\2026' : 'D:\\工作\\2026';
    const file = { name: fileName, path: `${dir}\\${fileName}` };
    const skill = { name: 'pptx', path: 'C:\\Users\\me\\.touchai\\skills\\pptx\\SKILL.md' };
    const query = en ? 'Q3' : '季度';
    const files = en
        ? [
              { label: fileName, path: file.path, icon: '/img/file-icons/xlsx.svg' },
              { label: 'Q3 Report.docx', path: 'C:\\Users\\me\\Documents\\Q3 Report.docx', icon: '/img/file-icons/docx.svg' },
              { label: 'Q3 Report Assets', path: 'E:\\Backup\\Q3 Report Assets', icon: '/img/file-icons/folder.svg' },
          ]
        : [
              { label: fileName, path: file.path, icon: '/img/file-icons/xlsx.svg' },
              { label: '季度汇报.docx', path: 'C:\\Users\\me\\Documents\\季度汇报.docx', icon: '/img/file-icons/docx.svg' },
              { label: '季度汇报素材', path: 'E:\\备份\\季度汇报素材', icon: '/img/file-icons/folder.svg' },
          ];
    const skillPicker = {
        listId: 'skill-picker-kb',
        query: 'ppt',
        loading: false,
        error: null,
        highlightedIndex: -1,
        candidates: [
            {
                name: 'pptx',
                path: skill.path,
                description: en
                    ? 'Create and edit presentations (.pptx): build slides from an outline, lay them out, add charts.'
                    : '制作、编辑演示文稿（.pptx）：按大纲生成幻灯片、排版、加图表。',
                shortDescription: en ? 'Create and edit presentations (.pptx)' : '制作、编辑演示文稿（.pptx）',
                scope: 'global',
                builtIn: false,
            },
        ],
    } as never;
    const text = en ? 'summarize into 3 slides' : '总结要点，做成三页';
    const userMessage = {
        id: 'user-1',
        role: 'user',
        content: text,
        timestamp: Date.UTC(2026, 11, 8, 6, 30),
        attachments: [{ id: 'kb-file', type: 'file', name: file.name, path: file.path }],
        inputSnapshot: {
            text,
            editorDoc: {
                type: 'doc',
                content: [
                    {
                        type: 'paragraph',
                        content: [
                            { type: 'skillTag', attrs: { name: skill.name, path: skill.path } },
                            { type: 'text', text },
                        ],
                    },
                ],
            },
        },
    } as never;
    // createBashApprovalRequest (modules/tools/builtin/bash/create.io.ts) for Git Bash on Windows:
    // title tt('命令执行确认'), reason t('builtInTools.bash.gitBashApproval'), command "shell\ncmd\ncwd".
    const approval = {
        title: tt('命令执行确认'),
        description: en
            ? 'Build a three-slide deck from the spreadsheet with python-pptx.'
            : '用 python-pptx 按表格要点生成三页演示文稿。',
        command: `Git Bash\npython make_deck.py ${en ? `"${fileName}"` : fileName} --pages 3\n${dir}`,
        riskLabel: '',
        reason: t('builtInTools.bash.gitBashApproval'),
        commandLabel: '',
        approveLabel: t('conversation.approval.approve'),
        rejectLabel: t('conversation.approval.reject'),
        enterHint: 'Enter',
        escHint: 'Esc',
        keyboardApproveDelayMs: 450,
    } as never;
    const createdAt = Date.now() - 3000;
    const answer = en
        ? 'Done: Q3 Report.pptx, three slides — Revenue overview, Growth highlights, Next-quarter plan.'
        : '做好了：季度汇报.pptx 共三页——营收概览、增长亮点、下季度计划。';
</script>
