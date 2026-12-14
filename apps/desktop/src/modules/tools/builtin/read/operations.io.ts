// Copyright (c) 2026. 千诚. Licensed under GPL v3

import {
    basename,
    desktopDir,
    dirname,
    isAbsolute,
    resolve as resolvePath,
} from '@/platform/files';
import { type DirEntry, open, readDir, stat } from '@/platform/files';
import { detectImageMimeType } from '@/utils/imageSignature';
import { normalizeOptionalString, truncateText } from '@/utils/text';

import type {
    BaseBuiltInToolExecutionContext,
    BuiltInToolConversationSemantic,
} from '../../contracts/builtin';
import type { ToolApprovalRequest } from '../../contracts/events';
import type {
    ToolAttachment as AttachmentIndex,
    ToolAttachmentCapabilities,
    ToolMessages,
} from '../../contracts/host';
import { parseToolArguments, z } from '../../execution/schema';
import {
    DEFAULT_READ_LIMIT,
    DEFAULT_READ_OFFSET,
    MAX_BINARY_SNIFF_BYTES,
    MAX_LINE_LENGTH,
    MAX_READ_BYTES,
    MAX_READ_BYTES_LABEL,
    MAX_SUGGESTIONS,
    rasterImageExtensions,
    READ_TOOL_NAME,
    readArgsSchema,
} from './constants';

const FILE_READ_CHUNK_BYTES = 64 * 1024;

interface TextReadWindow {
    offset: number;
    raw: string[];
    count: number;
    more: boolean;
    cut: boolean;
}

type ReadTextWindowOutcome = { kind: 'text'; window: TextReadWindow } | { kind: 'image' };

export function createReadOperations(input: {
    messages: ToolMessages;
    attachments: ToolAttachmentCapabilities;
}) {
    const t = input.messages.t.bind(input.messages);
    const tt = input.messages.tt.bind(input.messages);
    const createAttachment = input.attachments.create.bind(input.attachments);
    let desktopDirectory: Promise<string> | undefined;

    type ReadToolArgs = z.infer<typeof readArgsSchema>;
    type ReadTargetKind = 'directory' | 'image' | 'pdf' | 'file';

    function getPathLeaf(input: string): string {
        const normalized = input.trim().replace(/[\\/]+$/, '');
        const segments = normalized.split(/[\\/]+/);
        return segments[segments.length - 1] || normalized;
    }

    function getPathExtension(input: string): string {
        const leaf = getPathLeaf(input);
        const dotIndex = leaf.lastIndexOf('.');
        return dotIndex >= 0
            ? leaf
                  .slice(dotIndex + 1)
                  .trim()
                  .toLowerCase()
            : '';
    }

    function formatDirectoryEntry(entry: DirEntry): string {
        if (entry.isDirectory) {
            return `${entry.name}/`;
        }

        if (entry.isSymlink) {
            return `${entry.name}@`;
        }

        return entry.name;
    }

    function truncateLine(text: string): string {
        if (text.length <= MAX_LINE_LENGTH) return text;
        const end =
            (text.charCodeAt(MAX_LINE_LENGTH) & 0xfc00) === 0xdc00
                ? MAX_LINE_LENGTH - 1
                : MAX_LINE_LENGTH;
        const maxLineSuffix = t('builtInTools.read.lineTruncated', {
            maxChars: MAX_LINE_LENGTH,
        });
        return `${text.slice(0, end)}${maxLineSuffix}`;
    }

    function resolveMediaKind(path: string): Exclude<ReadTargetKind, 'directory' | 'file'> | null {
        const extension = getPathExtension(path);
        if (extension === 'pdf') {
            return 'pdf';
        }

        if (rasterImageExtensions.has(extension)) {
            return 'image';
        }

        return null;
    }

    async function resolveReadPath(filePath: string): Promise<string> {
        const trimmed = filePath.trim();
        if (await isAbsolute(trimmed)) {
            return trimmed;
        }

        const desktopPath = await (desktopDirectory ??= desktopDir());
        return resolvePath(desktopPath, trimmed);
    }

    async function createMissingPathMessage(path: string): Promise<string> {
        try {
            const [parentPath, fileName] = await Promise.all([dirname(path), basename(path)]);
            const entries = await readDir(parentPath);
            const suggestions = entries
                .map((entry) => entry.name)
                .filter((name) => {
                    const lowerName = name.toLowerCase();
                    const lowerTarget = fileName.toLowerCase();
                    return lowerName.includes(lowerTarget) || lowerTarget.includes(lowerName);
                })
                .sort((left, right) => left.localeCompare(right))
                .slice(0, MAX_SUGGESTIONS);

            if (suggestions.length === 0) {
                return t('builtInTools.read.fileNotFound', { path });
            }

            return [
                t('builtInTools.read.fileNotFound', { path }),
                '',
                t('builtInTools.read.didYouMean'),
                ...suggestions,
            ].join('\n');
        } catch {
            return t('builtInTools.read.fileNotFound', { path });
        }
    }

    function isBinarySample(bytes: Uint8Array): boolean {
        let nonPrintableCount = 0;
        for (const value of bytes) {
            if (value === 0) return true;
            if (value < 9 || (value > 13 && value < 32)) nonPrintableCount++;
        }
        return nonPrintableCount > bytes.length * 0.3;
    }

    async function readDirectoryContent(path: string, args: ReadToolArgs): Promise<string> {
        const entries = (await readDir(path)).map((entry) => formatDirectoryEntry(entry));
        entries.sort((left, right) => left.localeCompare(right));

        const offset = args.offset ?? DEFAULT_READ_OFFSET;
        const limit = args.limit ?? DEFAULT_READ_LIMIT;
        const startIndex = offset - 1;
        const sliced = entries.slice(startIndex, startIndex + limit);
        const truncated = startIndex + sliced.length < entries.length;

        return [
            `<path>${path}</path>`,
            '<type>directory</type>',
            '<entries>',
            ...sliced,
            truncated
                ? `\n(${t('builtInTools.read.directoryMore', {
                      shown: sliced.length,
                      total: entries.length,
                      nextOffset: offset + sliced.length,
                  })})`
                : `\n(${t('builtInTools.read.directoryCount', { count: entries.length })})`,
            '</entries>',
        ].join('\n');
    }

    async function readTextWindow(
        path: string,
        args: ReadToolArgs,
        fileSize: number,
        signal?: AbortSignal
    ): Promise<ReadTextWindowOutcome> {
        const offset = args.offset ?? DEFAULT_READ_OFFSET;
        const limit = args.limit ?? DEFAULT_READ_LIMIT;
        const raw: string[] = [];
        let count = 0;
        let more = false;
        let cut = false;
        const checkCancelled = () => {
            if (signal?.aborted) {
                throw new Error(t('common.requestCancelled'));
            }
        };

        checkCancelled();
        if (fileSize === 0) return { kind: 'text', window: { offset, raw, count, more, cut } };

        const decoder = new TextDecoder();
        const encoder = new TextEncoder();
        const buffer = new Uint8Array(Math.min(FILE_READ_CHUNK_BYTES, fileSize));
        let bytes = 0;
        let linePrefix = '';
        let hasUnterminatedLine = false;
        const finishLine = (terminated: boolean) => {
            count++;
            hasUnterminatedLine = false;
            if (count < offset) return;

            const line = truncateLine(
                terminated && linePrefix.endsWith('\r') ? linePrefix.slice(0, -1) : linePrefix
            );
            linePrefix = '';
            const nextSize = encoder.encode(line).length + (raw.length > 0 ? 1 : 0);
            if (bytes + nextSize > MAX_READ_BYTES) {
                cut = true;
                more = true;
                return;
            }
            raw.push(line);
            bytes += nextSize;
        };

        const file = await open(path, { read: true });
        try {
            let firstRead = true;
            while (!more) {
                checkCancelled();
                const read = await file.read(buffer);
                checkCancelled();
                const input = buffer.subarray(0, read ?? 0);
                if (firstRead) {
                    const sample = input.subarray(0, MAX_BINARY_SNIFF_BYTES);
                    if (detectImageMimeType(sample)) return { kind: 'image' };
                    if (isBinarySample(sample)) {
                        throw new Error(t('builtInTools.read.binaryUnsupported', { path }));
                    }
                }
                firstRead = false;
                const text = decoder.decode(input, { stream: Boolean(read) });
                let cursor = 0;
                while (cursor < text.length && !more) {
                    if (raw.length === limit) {
                        more = true;
                        break;
                    }
                    const newline = text.indexOf('\n', cursor);
                    const end = newline === -1 ? text.length : newline;
                    if (count + 1 >= offset) {
                        // Keep one extra character for truncation and one for a possible CRLF.
                        const remaining = MAX_LINE_LENGTH + 2 - linePrefix.length;
                        linePrefix += text.slice(cursor, Math.min(end, cursor + remaining));
                    }
                    if (newline === -1) hasUnterminatedLine = true;
                    else finishLine(true);
                    cursor = end + 1;
                }
                if (!read) {
                    if (hasUnterminatedLine && !more) finishLine(false);
                    break;
                }
            }
        } finally {
            await file.close();
        }

        return { kind: 'text', window: { offset, raw, count, more, cut } };
    }

    function formatTextReadResult(path: string, window: TextReadWindow): string {
        if (window.count < window.offset && !(window.count === 0 && window.offset === 1)) {
            throw new Error(
                t('builtInTools.read.offsetOutOfRange', {
                    offset: window.offset,
                    total: window.count,
                })
            );
        }

        let output = [`<path>${path}</path>`, '<type>file</type>', '<content>'].join('\n');
        if (window.raw.length > 0) {
            output += `\n${window.raw
                .map((line, index) => `${window.offset + index}: ${line}`)
                .join('\n')}`;
        }

        const lastLine = window.offset + window.raw.length - 1;
        const nextOffset = lastLine + 1;

        if (window.cut) {
            output += `\n\n(${t('builtInTools.read.outputCapped', {
                limit: MAX_READ_BYTES_LABEL,
                start: window.offset,
                end: lastLine,
                nextOffset,
            })})`;
        } else if (window.more) {
            output += `\n\n(${t('builtInTools.read.linesMore', {
                start: window.offset,
                end: lastLine,
                nextOffset,
            })})`;
        } else {
            output += `\n\n(${t('builtInTools.read.endOfFile', { total: window.count })})`;
        }

        output += '\n</content>';
        return output;
    }

    async function buildMediaReadResult(
        path: string,
        kind: 'image' | 'pdf'
    ): Promise<{ result: string; attachments: AttachmentIndex[] }> {
        const attachment = await createAttachment(kind === 'image' ? 'image' : 'file', path);
        const label = kind === 'image' ? 'image' : 'pdf';

        return {
            result: [
                `<path>${path}</path>`,
                `<type>${label}</type>`,
                '<content>',
                kind === 'image'
                    ? t('builtInTools.read.imageAttached')
                    : t('builtInTools.read.pdfAttached'),
                '</content>',
            ].join('\n'),
            attachments: [attachment],
        };
    }

    function buildReadConversationSemantic(
        args: Record<string, unknown>
    ): BuiltInToolConversationSemantic {
        const rawPath = normalizeOptionalString(args.filePath, { collapseWhitespace: true });
        return {
            action: 'read',
            target: rawPath
                ? truncateText(getPathLeaf(rawPath), 120)
                : t('builtInTools.read.localFileTarget'),
        };
    }

    /**
     * 构建 Read 工具审批请求。
     * 读取本地文件/目录会把路径和内容暴露给模型，因此默认需要用户显式批准。
     */
    async function buildReadApprovalRequest(
        args: Record<string, unknown>
    ): Promise<ToolApprovalRequest | null> {
        let parsedArgs: ReadToolArgs;
        try {
            parsedArgs = parseToolArguments(READ_TOOL_NAME, readArgsSchema, args);
        } catch {
            return null;
        }

        const resolvedPath = await resolveReadPath(parsedArgs.filePath);
        return {
            title: tt('读取本地内容确认'),
            description: '',
            command: resolvedPath,
            riskLabel: '',
            reason: tt('此操作会读取本地文件或目录内容，并将结果发送给模型。'),
            commandLabel: '',
            approveLabel: tt('批准'),
            rejectLabel: tt('拒绝'),
            enterHint: 'Enter',
            escHint: 'Esc',
            keyboardApproveDelayMs: 450,
        };
    }

    async function executeReadFile(
        args: Record<string, unknown>,
        context: BaseBuiltInToolExecutionContext
    ): Promise<{
        result: string;
        attachments?: AttachmentIndex[];
    }> {
        const parsedArgs = parseToolArguments(READ_TOOL_NAME, readArgsSchema, args);
        const path = await resolveReadPath(parsedArgs.filePath);

        let info: Awaited<ReturnType<typeof stat>>;
        try {
            info = await stat(path);
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.toLowerCase().includes('not found')) {
                const missingPathError = new Error(await createMissingPathMessage(path));
                (missingPathError as Error & { cause?: unknown }).cause = error;
                throw missingPathError;
            }

            throw error;
        }

        let kind: ReadTargetKind = info.isDirectory ? 'directory' : 'file';
        if (!info.isDirectory) {
            kind = resolveMediaKind(path) ?? 'file';
        }

        if (kind === 'directory') {
            return {
                result: await readDirectoryContent(path, parsedArgs),
            };
        }

        if (kind === 'image' || kind === 'pdf') {
            return buildMediaReadResult(path, kind);
        }

        const outcome = await readTextWindow(path, parsedArgs, info.size, context.signal);
        if (outcome.kind === 'image') return buildMediaReadResult(path, 'image');
        return { result: formatTextReadResult(path, outcome.window) };
    }

    return Object.freeze({
        buildReadConversationSemantic,
        buildReadApprovalRequest,
        executeReadFile,
    });
}
