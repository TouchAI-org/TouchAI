// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { defaultTreeAdapter, type DefaultTreeAdapterTypes, html, parse, serialize } from 'parse5';
import uiSource from 'virtual:touchai-miniapp-ui';
import { z } from 'zod';

import guestSource from '@/components/miniapps/guest.js?raw';
import { normalizeMiniappRuntimeTheme } from '@/components/miniapps/runtimeTheme';
import type { MiniappThemeVariable } from '@/components/miniapps/theme';
import { MiniappContractError } from '@/types/miniapp/errors';
import { copyJsonObject } from '@/types/miniapp/json';
import type { VisualReplyThemeSnapshot } from '@/utils/visualReply/theme';

const MAX_HTML_BYTES = 1024 * 1024;
const MAX_SOURCE_CHARS = 8 * 1024 * 1024;
const MAX_DOCUMENT_NODES = 10000;
const MAX_DOCUMENT_DEPTH = 64;
const documentSchema = z
    .object({
        html: z.string().min(1).max(MAX_HTML_BYTES),
        parameters: z.unknown().optional(),
        bindTheme: z.boolean().default(true),
    })
    .strict();

// The shared transport has no canvas token yet. Apps keep their CSS fallback for it.
const themeAliases = {
    '--touchai-color-surface': '--touchai-color-surface-raised',
    '--touchai-color-text': '--touchai-color-text-primary',
    '--touchai-color-text-muted': '--touchai-color-text-secondary',
    '--touchai-color-border': '--touchai-color-border-subtle',
    '--touchai-color-accent': '--touchai-color-primary',
    '--touchai-color-focus': '--touchai-color-focus',
    '--touchai-font-sans': '--touchai-font-sans',
    '--touchai-font-mono': '--touchai-font-mono',
    '--touchai-radius-control': '--touchai-radius-control',
    '--touchai-radius-card': '--touchai-radius-card',
} satisfies Partial<Record<MiniappThemeVariable, keyof VisualReplyThemeSnapshot>>;

const DOCUMENT_CSP = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    'img-src data:',
    'font-src data:',
    "connect-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
].join('; ');

export interface MiniappDocumentInput {
    readonly html: string;
    readonly parameters?: unknown;
    readonly bindTheme?: boolean;
}

function invalidDocument(): never {
    throw new MiniappContractError('INVALID_DOCUMENT');
}

function validateDocument(input: unknown) {
    const result = documentSchema.safeParse(input);
    if (!result.success) invalidDocument();
    if (new TextEncoder().encode(result.data.html).byteLength > MAX_HTML_BYTES) invalidDocument();
    return {
        html: result.data.html,
        parameters: copyJsonObject(
            result.data.parameters === undefined ? {} : result.data.parameters,
            'INVALID_DOCUMENT'
        ),
        bindTheme: result.data.bindTheme,
    };
}

/** The shared frame watches this complete input, so changing parameters creates a new document. */
export function createMiniappFrameSource(input: MiniappDocumentInput): string {
    return JSON.stringify(validateDocument(input));
}

function prepareTree(document: DefaultTreeAdapterTypes.Document) {
    const pending: { node: DefaultTreeAdapterTypes.Node; depth: number }[] = [
        { node: document, depth: 0 },
    ];
    let nodes = 0;
    let head: DefaultTreeAdapterTypes.Element | undefined;
    while (pending.length) {
        const { node, depth } = pending.pop()!;
        if (++nodes > MAX_DOCUMENT_NODES || depth > MAX_DOCUMENT_DEPTH) invalidDocument();
        if ('tagName' in node) {
            if (node.tagName === 'head' && node.namespaceURI === html.NS.HTML) head = node;
            const directive = node.attrs
                .find((attr) => attr.name === 'http-equiv')
                ?.value.trim()
                .toLowerCase();
            if (node.tagName === 'base' || (node.tagName === 'meta' && directive === 'refresh')) {
                defaultTreeAdapter.detachNode(node);
                continue;
            }
            if (node.tagName === 'template' && 'content' in node) {
                pending.push({
                    node: (node as DefaultTreeAdapterTypes.Template).content,
                    depth: depth + 1,
                });
            }
        }
        if ('childNodes' in node) {
            for (const child of node.childNodes) pending.push({ node: child, depth: depth + 1 });
        }
    }
    if (!head) invalidDocument();
    return head;
}

/** Self-contained document profile only; native package assets and capabilities are separate gates. */
export function createMiniappSrcdoc(
    source: string,
    nonce: string,
    theme: VisualReplyThemeSnapshot
): string {
    if (
        typeof source !== 'string' ||
        source.length > MAX_SOURCE_CHARS ||
        typeof nonce !== 'string' ||
        !/^[a-z\d-]{1,128}$/iu.test(nonce)
    )
        invalidDocument();
    let decoded: unknown;
    try {
        decoded = JSON.parse(source);
    } catch {
        invalidDocument();
    }
    const input = validateDocument(decoded);
    // parse5 has no browser or network side effects while processing untrusted markup.
    const document = parse(input.html);
    const head = prepareTree(document);
    if (!document.childNodes.some((node) => node.nodeName === '#documentType')) {
        defaultTreeAdapter.setDocumentType(document, 'html', '', '');
    }
    const policy = defaultTreeAdapter.createElement('meta', html.NS.HTML, [
        { name: 'http-equiv', value: 'Content-Security-Policy' },
        { name: 'content', value: DOCUMENT_CSP },
    ]);
    const bootstrap = defaultTreeAdapter.createElement('script', html.NS.HTML, [
        {
            name: 'data-miniapp-bootstrap',
            value: JSON.stringify({
                nonce,
                parameters: input.parameters,
                bindTheme: input.bindTheme,
                aliases: themeAliases,
                theme: normalizeMiniappRuntimeTheme(theme),
            }),
        },
    ]);
    defaultTreeAdapter.insertText(bootstrap, guestSource);
    const ui = defaultTreeAdapter.createElement('script', html.NS.HTML, []);
    defaultTreeAdapter.insertText(ui, uiSource);
    const first = head.childNodes[0];
    for (const node of [policy, ui, bootstrap]) {
        if (first) defaultTreeAdapter.insertBefore(head, node, first);
        else defaultTreeAdapter.appendChild(head, node);
    }
    return serialize(document);
}
