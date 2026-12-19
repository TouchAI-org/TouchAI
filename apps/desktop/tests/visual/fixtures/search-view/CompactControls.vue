<script setup lang="ts">
    import { computed, ref, watch } from 'vue';

    import type { Index } from '@/app/api/attachments/presentation';
    import { Card } from '@/components/ui/card';
    import { CodeBlock } from '@/components/ui/code-block';
    import { CodeSurface } from '@/components/ui/code-surface';
    import { setLocale } from '@/i18n';
    import AskUserApproval from '@/views/SearchView/components/AskUser/AskUserApproval.vue';
    import AskUserQuestions, {
        type AskUserQuestion,
    } from '@/views/SearchView/components/AskUser/AskUserQuestions.vue';
    import { resolveAskUserMaxHeight } from '@/views/SearchView/searchSurfaceLayout';

    import { providePreviewCapabilities } from './previewDeps';
    import SearchInputPreview from './SearchInputPreview.vue';

    const {
        mode = 'approval',
        width = 750,
        height = 384,
        questions = undefined,
        initialAttachments = undefined,
        streamingCode: streamingCodeProp = false,
    } = defineProps<{
        mode?: 'approval' | 'questions' | 'skills' | 'files' | 'caret' | 'code';
        width?: number;
        height?: number;
        questions?: AskUserQuestion[];
        initialAttachments?: Index[];
        streamingCode?: boolean;
    }>();
    providePreviewCapabilities();
    setLocale('zh-CN');
    const requestMaxHeight = computed(() => resolveAskUserMaxHeight(height, 60));
    const defaultQuestions: AskUserQuestion[] = [
        {
            id: 'format',
            title: '希望怎样整理这份材料？',
            multiSelect: true,
            allowOther: true,
            skippable: true,
            layout: 'stacked',
            options: [
                { title: '提炼要点', description: '保留核心结论和关键数字' },
                { title: '列出待办', description: '将后续事项整理成可执行的清单' },
                { title: '整理引用', description: '汇总来源并附上原文链接' },
            ],
        },
    ];
    const decision = ref('');
    const approvalCreatedAt = Date.now();
    const command = [
        'python -c "',
        'import math',
        'def srgb2lin(c):',
        '    c = c / 255',
        '    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4',
        'def lin2xyz(r, g, b):',
        '    r, g, b = srgb2lin(r), srgb2lin(g), srgb2lin(b)',
        '    x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375',
        '    y = r * 0.2126729 + g * 0.7151522 + b * 0.0721750',
        '    z = r * 0.0193339 + g * 0.1191920 + b * 0.9503041',
        '    return x, y, z',
        'print(lin2xyz(247, 246, 243))',
        '"',
    ].join('\n');
    const streamingCodeOutput = ref('Output: ');
    const streamingCode = ref(streamingCodeProp);
    const longStreamedUrl = `https://example.test/${'long-path-segment/'.repeat(5)}`;

    watch(
        () => streamingCodeProp,
        (enabled) => {
            streamingCode.value = enabled ?? false;
        }
    );

    function appendLongStreamedUrl() {
        streamingCodeOutput.value += longStreamedUrl;
    }

    function finishStreamedCode() {
        streamingCode.value = false;
    }
</script>

<template>
    <div class="bg-background-primary p-6 font-serif">
        <div
            data-testid="compact-controls"
            class="search-view-container search-view-surface-card search-surface-elevated relative flex flex-col justify-end overflow-hidden border-0"
            :style="{ width: `${width}px`, height: `${height}px`, maxWidth: '100%' }"
        >
            <div v-if="mode === 'code'" class="p-6">
                <Card padding="none" data-testid="flush-code-card">
                    <div class="px-3 py-2 text-sm">Bash</div>
                    <CodeBlock variant="flush">
                        <CodeSurface
                            v-if="streamingCodeProp"
                            data-testid="streamed-code-output"
                            variant="plain"
                            :text="streamingCodeOutput"
                            :streaming="streamingCode"
                        />
                        <CodeSurface v-else variant="plain" text="printf 'TouchAI'" />
                    </CodeBlock>
                    <div v-if="streamingCodeProp" class="flex gap-2 p-2">
                        <button data-testid="append-long-url" @click="appendLongStreamedUrl">
                            Append output
                        </button>
                        <button data-testid="finish-code-stream" @click="finishStreamedCode">
                            Finish output
                        </button>
                    </div>
                </Card>
            </div>
            <SearchInputPreview
                conversation
                :initial-attachments="initialAttachments"
                :initial-query="
                    mode === 'skills' ? '/' : mode === 'files' ? '@touchai-visual-fixture' : ''
                "
            >
                <template #overlay>
                    <div
                        v-if="mode === 'approval'"
                        class="composer-overlay"
                        :style="{ maxHeight: `${requestMaxHeight}px` }"
                    >
                        <AskUserApproval
                            :request="{
                                title: '命令执行确认',
                                description:
                                    '用脚本精确计算两个颜色的 Lab/LCh/HSL 等色彩学数值，避免口算误差',
                                command,
                                callId: 'preview-command',
                                riskLabel: '',
                                reason: '',
                                commandLabel: '',
                                approveLabel: '',
                                rejectLabel: '',
                                enterHint: '',
                                escHint: '',
                            }"
                            request-id="preview-command"
                            :created-at="approvalCreatedAt"
                            :max-height="requestMaxHeight"
                            armed
                            @decide="
                                (_, approved) => (decision = approved ? 'approved' : 'rejected')
                            "
                        />
                    </div>
                    <div
                        v-if="mode === 'questions'"
                        class="ask-user-panel composer-overlay"
                        :style="{ maxHeight: `${requestMaxHeight}px` }"
                    >
                        <AskUserQuestions
                            floating
                            :max-height="requestMaxHeight"
                            :questions="questions ?? defaultQuestions"
                            @complete="decision = 'answered'"
                        />
                    </div>
                </template>
            </SearchInputPreview>
        </div>
        <output>{{ decision }}</output>
    </div>
</template>
