<script setup>
    import { ref, onBeforeUnmount } from 'vue';
    import { EditorContent, useEditor } from '@tiptap/vue-3';
    import { CheckboxNode } from 'markstream-vue';
    import { StreamCode } from 'stream-diffs/vue';
    import codeSurfaceStyles from '../../src/styles/markdown-code-surface.css?inline';
    import CustomSelect from '../../src/components/CustomSelect.vue';
    import SearchableSelect from '../../src/components/SearchableSelect.vue';
    import Button from '../../src/components/ui/button/Button.vue';
    import LogoButton from '../../src/components/ui/button/LogoButton.vue';
    import Switch from '../../src/components/ui/switch/Switch.vue';
    import Input from '../../src/components/ui/input/Input.vue';
    import SearchField from '../../src/components/ui/search-field/SearchField.vue';
    import ListRow from '../../src/components/ui/list-row/ListRow.vue';
    import Highlight from '../../src/components/ui/highlight/Highlight.vue';
    import InlineLink from '../../src/components/ui/inline-link/InlineLink.vue';
    import AttachmentCard from '../../src/components/ui/attachment/AttachmentCard.vue';
    import AttachmentStack from '../../src/components/ui/attachment/AttachmentStack.vue';
    import ResultItem from '../../src/components/ui/result-panel/ResultItem.vue';
    import ResultShortcut from '../../src/components/ui/result-panel/ResultShortcut.vue';
    import { createWidgetRenderer } from '../../src/components/widgets/runtime';
    import '../../src/views/SearchView/components/AskUser/styles/tokens.css';
    import '../../src/views/SearchView/components/SearchBar/tags/attachment';
    import { createSearchEditorExtensions } from '../../src/views/SearchView/components/SearchBar/utils/tiptap';
    const enabled = ref(false),
        checked = ref(false),
        clicks = ref(0);
    const selected = ref('a'),
        choices = [
            { value: 'a', label: 'Option A' },
            { value: 'b', label: 'Option B' },
        ];
    const editor = useEditor({
        extensions: createSearchEditorExtensions({}),
        content: {
            type: 'doc',
            content: [
                {
                    type: 'paragraph',
                    content: [
                        {
                            type: 'modelTag',
                            attrs: { modelId: 'model', modelName: 'Model', providerId: null },
                        },
                        {
                            type: 'attachmentTag',
                            attrs: { attachmentId: 'file', fileName: 'file.txt', fileType: 'file' },
                        },
                        { type: 'text', text: ' Draft' },
                    ],
                },
            ],
        },
    });
    window.focusEditor = () => editor.value;
    onBeforeUnmount(() => editor.value?.destroy());
    const image =
        'data:image/svg+xml,' +
        encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" width="192" height="96"><rect width="192" height="96" fill="#d6d5ce"/><circle cx="96" cy="48" r="24" fill="#63635e"/></svg>'
        );
    const variants = [
        'primary',
        'default',
        'strong',
        'destructive',
        'danger',
        'outline',
        'outline-neutral',
        'secondary',
        'ghost',
        'ghost-neutral',
        'chrome',
        'logo',
        'tag-close',
        'link',
        'floating',
    ];
    window.mountFocusWidget = () => {
        const host = document.createElement('div');
        host.id = 'widget';
        document.querySelector('main').prepend(host);
        const widget = createWidgetRenderer(host);
        window.destroyFocusWidget = () => widget.destroy();
        widget.render({
            widgetId: 'focus',
            phase: 'ready',
            title: 'Form',
            description: '',
            html: '<style>button:focus-visible{box-shadow:0 0 0 2px blue}input:focus{outline:2px solid blue}</style><label><input type="checkbox" id="widget-check"> Enabled</label><input type="text" aria-label="Widget value" value="value"><button id="widget-action">Apply</button><a href="#details">Details</a>',
        });
    };
</script>
<template>
    <main class="space-y-4 bg-background p-6 font-serif text-text-primary" data-tooltip-boundary>
        <section class="flex flex-wrap gap-2">
            <Button
                v-for="variant in variants"
                :key="variant"
                :variant="variant"
                :data-case="variant"
                @click="clicks++"
            >
                {{ variant }}
            </Button>
        </section>
        <output data-clicks>{{ clicks }}</output>
        <LogoButton data-case="model-logo">M</LogoButton>
        <div class="flex items-center gap-2">
            <input id="enabled" v-model="checked" data-case="native-checkbox" type="checkbox" />
            <label for="enabled">Enabled</label>
        </div>
        <Switch v-model="enabled" data-case="switch" aria-label="Tool enabled" />
        <Input data-case="input" aria-label="Value" model-value="Existing value" />
        <Input variant="filled" data-case="filled-input" aria-label="Filled value" />
        <SearchField variant="filled" data-case="filled-search" aria-label="Search" />
        <SearchField data-case="bare-search" aria-label="Popover search" />
        <Input
            data-case="number-input"
            aria-label="Timeout"
            model-value="6"
            type="number"
            min="0"
            max="120000"
        />
        <section data-picker="custom">
            <CustomSelect v-model="selected" :options="choices" />
        </section>
        <section data-picker="searchable">
            <SearchableSelect v-model="selected" :options="choices" />
        </section>
        <section class="ask-user-panel">
            <Button variant="chrome" size="sm">Back</Button>
            <Button variant="primary" size="sm">Allow</Button>
        </section>
        <section class="search-bar-container"><EditorContent :editor="editor" /></section>
        <StreamCode
            code="Plain code content"
            language="text"
            file-name="example.txt"
            :options="{ unsafeCSS: codeSurfaceStyles }"
            :file-options="{ unsafeCSS: codeSurfaceStyles }"
        />
        <ListRow data-case="list-row">Existing session</ListRow>
        <ResultItem label="Existing file.txt" data-case="result" />
        <ResultShortcut as="button" label="Open" :keys="['Enter']" data-case="shortcut" />
        <InlineLink><a href="#details" data-case="link-content">Source link</a></InlineLink>
        <section class="touchai-markdown">
            <div class="markstream-vue">
                <CheckboxNode :node="{ type: 'checkbox', checked: false }" />
                <CheckboxNode :node="{ type: 'checkbox', checked: true }" />
                <mark class="highlight-node" data-case="markdown-match">Matching text</mark>
            </div>
        </section>
        <Highlight data-case="match">Matching text</Highlight>
        <AttachmentCard name="Image" :preview="image" thumbnail="single" data-case="image" />
        <AttachmentStack
            :items="[
                { id: 'a', name: 'a.txt' },
                { id: 'b', name: 'b.txt' },
            ]"
        />
        <div class="touchai-image-preview">
            <button class="pswp__button" data-case="viewer" aria-label="Close image">×</button>
        </div>
    </main>
</template>
<style scoped src="../../src/views/SearchView/components/SearchBar/style.css"></style>
