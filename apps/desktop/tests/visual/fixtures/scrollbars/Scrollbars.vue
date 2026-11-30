<script setup lang="ts">
    import MarkdownContent from '@components/MarkdownContent.vue';
    import { Button } from '@components/ui/button';
    import { Dialog, DialogContent, DialogTitle } from '@components/ui/dialog';
    import {
        Select,
        SelectContent,
        SelectItem,
        SelectTrigger,
        SelectValue,
    } from '@components/ui/select';
    import { onMounted, onUnmounted, ref } from 'vue';

    import { createWidgetRenderer } from '@/components/widgets';
    import { setLocale } from '@/i18n';

    import { providePreviewCapabilities } from '../search-view/previewDeps';

    defineOptions({ name: 'ScrollbarExamples' });
    providePreviewCapabilities();
    setLocale('en-US');
    const code = (lines: number) =>
        '```typescript\n' +
        Array.from(
            { length: lines },
            (_, index) =>
                `const record${index} = { label: "A long code line remains selectable and scrollable without wrapping", enabled: true };`
        ).join('\n') +
        '\n```';
    const final = ref(false);
    const dialogOpen = ref(false);
    const widget = ref<HTMLElement>();
    let renderer: ReturnType<typeof createWidgetRenderer>;
    onMounted(() => {
        renderer = createWidgetRenderer(widget.value!);
        renderer.render({
            widgetId: 'scroll-test',
            title: 'Code widget',
            description: '',
            phase: 'ready',
            html: `<pre id="widget-code" tabindex="0" style="height:160px;overflow:auto;white-space:pre">${Array.from({ length: 40 }, (_, i) => `widget line ${i} ${'long source '.repeat(15)}`).join('\n')}</pre>`,
        });
    });
    onUnmounted(() => renderer?.destroy());
</script>

<template>
    <main class="mx-auto flex max-w-3xl flex-col gap-4 bg-background p-4">
        <div class="flex flex-wrap items-center gap-3">
            <Button @click="final = true">Finish stream</Button>
            <Select>
                <SelectTrigger class="w-40">
                    <SelectValue placeholder="Select a model" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem v-for="i in 60" :key="i" :value="String(i)">
                        Model {{ i }}
                    </SelectItem>
                </SelectContent>
            </Select>
            <Button variant="secondary" @click="dialogOpen = true">Open settings dialog</Button>
            <Dialog v-model:open="dialogOpen">
                <DialogContent>
                    <DialogTitle>Settings</DialogTitle>
                    <p v-for="i in 60" :key="i">Setting {{ i }}</p>
                </DialogContent>
            </Dialog>
        </div>
        <textarea
            aria-label="Draft"
            class="h-24 resize-none rounded-control bg-card p-3"
            :value="'Editable line\n'.repeat(30)"
        />
        <div ref="widget" data-testid="widget" />
        <MarkdownContent
            data-testid="short-code"
            :content="'```powershell\nwinget install Ollama.Ollama\nollama run qwen2.5:0.5b    # 或 qwen3:0.6b\n```'"
        />
        <MarkdownContent data-testid="normal-code" :content="code(45)" :final="final" />
        <MarkdownContent data-testid="long-code" :content="code(120)" />
        <MarkdownContent
            :content="
                '| Column | ' + 'Long header '.repeat(12) + '|\n|---|---|\n| value | Long value |'
            "
        />
    </main>
</template>
