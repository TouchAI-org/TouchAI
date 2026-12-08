// STUB for the website (not from pr-920): type-only stand-in for a desktop module the vendored UI imports types from.
// The two Tiptap types the tag NodeViews and userMessageParts name.
export interface JSONContent {
    type?: string;
    attrs?: Record<string, any>;
    content?: JSONContent[];
    text?: string;
    [key: string]: any;
}
export interface NodeViewProps {
    node: { attrs: Record<string, any>; [key: string]: any };
    decorations: readonly { type?: { attrs?: Record<string, any> }; [key: string]: any }[];
    deleteNode: () => void;
    selected?: boolean;
    [key: string]: any;
}
export interface DecorationWithType {
    type?: { attrs?: Record<string, any> };
    [key: string]: any;
}
