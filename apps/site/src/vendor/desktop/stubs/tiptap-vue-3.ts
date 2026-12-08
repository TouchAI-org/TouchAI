// STUB for the website (not from pr-920): replaces a Tauri/store/i18n dependency of the vendored UI.
// NodeViewWrapper renders the node's wrapper element, as Tiptap does inside the editor.
import { defineComponent, h } from 'vue';
export const NodeViewWrapper = defineComponent({
    name: 'NodeViewWrapper',
    props: { as: { type: String, default: 'div' } },
    setup(props, { slots }) {
        return () => h(props.as, { 'data-node-view-wrapper': '', style: 'white-space: normal' }, slots.default?.());
    },
});
export const EditorContent = defineComponent({ name: 'EditorContent', setup: () => () => null });
