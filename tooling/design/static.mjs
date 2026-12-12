// Copyright (c) 2026. 千诚. Licensed under GPL v3

import fs from 'node:fs';
import path from 'node:path';

import * as tseslint from 'typescript-eslint';
import * as vueParser from 'vue-eslint-parser';

const DESKTOP_SRC = 'apps/desktop/src';
const RAW_ELEMENTS = new Set(['button', 'input', 'select', 'kbd', 'table']);
const ERROR_TEXT_ELEMENTS = new Set(['p', 'span', 'div', 'small']);

const FAKE_HAIRLINE_RE = /\bborder(?:-[trblxy])?\s+border-hairline\b/gu;
const RAW_SHADOW_RE = /(?<![\w-])shadow-(?:sm|md|lg|xl|2xl)(?![\w-])/gu;
const RAW_RADIUS_RE =
    /(?<![\w-])rounded-(?:(?:t|r|b|l|tl|tr|br|bl|s|e|ss|se|es|ee)-)?(?:action|sm|md|lg|xl|2xl|3xl|\[[^\]]+\])(?![\w-])/gu;
const TINY_HEIGHT_RE = /(?<![\w-])(?:h-5|h-6|size-5|size-6)(?![\w-])/u;
const COMPACT_HEIGHT_RE = /(?<![\w-])(?:h-7|h-8|size-7|size-8)(?![\w-])/u;
const OVERSIZED_TINY_RADIUS_RE =
    /(?<![\w-])rounded-(?:control(?!-sm)|card|panel|window|shell)(?![\w-])/u;
const OVERSIZED_COMPACT_RADIUS_RE = /(?<![\w-])rounded-(?:card|panel|window|shell)(?![\w-])/u;
const PILL_TEXT_PADDING_RE = /(?<![\w-])px-(?:2(?:\.5)?|3(?:\.5)?|4|5|6)(?![\w-])/u;
const BOLD_SHIFT_RE =
    /(?:aria-checked|aria-selected|data-\[state=active\]|hover|focus):font-(?:bold|semibold)\b/gu;
const ROOT_MARGIN_RE = /(?<![\w-])m[trblxy]?-(?:\d+(?:\.\d+)?|px|auto)\b/u;
const IMPORTANT_SPACING_RE = /(?<![\w-])![mp][trblxy]?-[\w.-]+/gu;
const UI_EMOJI_RE = /\p{Extended_Pictographic}/u;
const CSS_PROSE_CONTENT_RE = /content\s*:\s*(['"])([^'"]*[\p{L}\p{Script=Han}][^'"]*)\1/gu;

function toPosix(p) {
    return p.split(path.sep).join('/');
}

function listFiles(dir) {
    if (!fs.existsSync(dir)) return [];
    const out = [];
    const stack = [dir];
    while (stack.length > 0) {
        const current = stack.pop();
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) {
                stack.push(full);
            } else if (entry.isFile()) {
                out.push(full);
            }
        }
    }
    return out.sort();
}

function lineNumberAt(source, index) {
    return source.slice(0, index).split('\n').length;
}

function walkTemplate(node, visit) {
    if (!node || typeof node !== 'object') return;
    visit(node);
    if (Array.isArray(node.children)) {
        for (const child of node.children) walkTemplate(child, visit);
    }
}

function extractAttrClassStrings(element) {
    const strings = [];
    for (const attr of element.startTag?.attributes ?? []) {
        if (!attr.directive && attr.key?.name === 'class' && attr.value?.value) {
            strings.push({ text: attr.value.value, line: attr.loc.start.line, isDynamic: false });
        } else if (
            attr.directive &&
            attr.key?.name?.name === 'bind' &&
            attr.key?.argument?.name === 'class' &&
            attr.value?.expression
        ) {
            const raw = collectLiteralStrings(attr.value.expression);
            for (const text of raw) {
                strings.push({ text, line: attr.loc.start.line, isDynamic: true });
            }
        }
    }
    return strings;
}

function collectLiteralStrings(node, acc = []) {
    if (!node || typeof node !== 'object') return acc;
    if (node.type === 'Literal' && typeof node.value === 'string') {
        acc.push(node.value);
    } else if (node.type === 'TemplateLiteral') {
        for (const q of node.quasis ?? []) {
            if (q.value?.cooked) acc.push(q.value.cooked);
        }
    } else if (node.type === 'Property' && node.key?.type === 'Literal') {
        if (typeof node.key.value === 'string') acc.push(node.key.value);
        collectLiteralStrings(node.value, acc);
        return acc;
    }
    for (const [k, v] of Object.entries(node)) {
        if (k === 'parent' || k === 'loc' || k === 'range') continue;
        if (Array.isArray(v)) {
            for (const item of v) collectLiteralStrings(item, acc);
        } else if (v && typeof v === 'object' && typeof v.type === 'string') {
            collectLiteralStrings(v, acc);
        }
    }
    return acc;
}

function hasConditionalDirective(element) {
    return (element.startTag?.attributes ?? []).some(
        (attr) => attr.directive && ['if', 'else-if', 'show'].includes(attr.key?.name?.name ?? '')
    );
}

function countHardcodedStyleValues(cssBody) {
    const clean = cssBody.replace(/\/\*[\s\S]*?\*\//gu, ' ');
    /*
     * A media query prelude cannot read a custom property - `@media (max-width: var(--x))` is
     * simply invalid CSS - so those numbers are structural breakpoints rather than design
     * values and are stripped before counting.
     */
    const withoutMediaQueryPreludes = clean.replace(/@media[^{]*\{/gu, '@media {');
    // `url(#abc)` and `#abc { ... }` are references and selectors, not design values.
    const withoutUrls = withoutMediaQueryPreludes.replace(/url\([^)]*\)/gu, '');
    const colors = withoutUrls.match(/(?<![\w-])#[0-9a-fA-F]{3,8}\b(?!\s*[{,])/gu) ?? [];
    const colorFunctions = withoutUrls.match(/\b(?:rgba?|hsla?)\(\s*[\d.]/gu) ?? [];
    // Absolute lengths and durations written out instead of read from a token, including the
    // ones hiding in a `var(...)` fallback. `em` is excluded because it scales with the
    // tokenized font size, zero lengths are absence rather than a value, and percentages are
    // geometry, not taste.
    const lengths =
        withoutMediaQueryPreludes.match(/(?<![\w.-])-?\d*\.?\d+(?:px|rem|ms|s)\b/gu) ?? [];
    const nonZeroLengths = lengths.filter((value) => Number.parseFloat(value) !== 0);
    return colors.length + colorFunctions.length + nonZeroLengths.length;
}

function inspectStyleBlock(cssBody, baseLine, relFile, isMotionOwner, findings, palette22Re) {
    const clean = cssBody.replace(/\/\*[\s\S]*?\*\//gu, (m) => m.replace(/[^\n]/gu, ' '));

    if (!isMotionOwner) {
        for (const match of clean.matchAll(/@keyframes\s+([a-zA-Z0-9_-]+)/gu)) {
            findings.push({
                ruleId: 'DS-ORPHAN-MOTION',
                file: relFile,
                line: baseLine + lineNumberAt(clean, match.index) - 1,
                reason: `Orphan @keyframes "${match[1]}" declared outside apps/desktop/src/styles/motion.css`,
                fix: 'Move animation keyframes to apps/desktop/src/styles/motion.css and consume a shared t-* class',
            });
        }
        for (const match of clean.matchAll(/cubic-bezier\s*\([^)]+\)/gu)) {
            findings.push({
                ruleId: 'DS-ORPHAN-MOTION',
                file: relFile,
                line: baseLine + lineNumberAt(clean, match.index) - 1,
                reason: `Ad-hoc ${match[0]} declared outside motion tokens`,
                fix: 'Use one of the locked curves (--ease-morph, --ease-enter, --ease-exit, --ease-in-out)',
            });
        }
    }

    for (const match of clean.matchAll(/\btransition(?:-property)?\s*:\s*all\b/gu)) {
        findings.push({
            ruleId: 'DS-ORPHAN-MOTION',
            file: relFile,
            line: baseLine + lineNumberAt(clean, match.index) - 1,
            reason: '`transition: all` animates unintended layout properties',
            fix: 'List explicit composited properties (transform, opacity, background-color, color)',
        });
    }

    for (const match of clean.matchAll(FAKE_HAIRLINE_RE)) {
        findings.push({
            ruleId: 'DS-FAKE-HAIRLINE',
            file: relFile,
            line: baseLine + lineNumberAt(clean, match.index) - 1,
            reason: `Fake 1px hairline "${match[0]}"`,
            fix: 'Use .hairline / .hairline-t|b|l|r / .divide-hairline instead of `border border-hairline`',
        });
    }

    for (const match of clean.matchAll(RAW_SHADOW_RE)) {
        findings.push({
            ruleId: 'DS-RAW-SHADOW',
            file: relFile,
            line: baseLine + lineNumberAt(clean, match.index) - 1,
            reason: `Raw Tailwind shadow utility "${match[0]}" bypasses Whisper Shadow tokens`,
            fix: 'Use shadow-control, shadow-popover, or shadow-window from semantic tokens',
        });
    }

    for (const match of clean.matchAll(CSS_PROSE_CONTENT_RE)) {
        const text = (match[2] ?? '').trim();
        if (/^\\[0-9a-fA-F]+$/u.test(text)) continue;
        if (/^(?:none|normal|open-quote|close-quote)$/iu.test(text)) continue;
        findings.push({
            ruleId: 'DS-CSS-CONTENT-TEXT',
            file: relFile,
            line: baseLine + lineNumberAt(clean, match.index) - 1,
            reason: `Hardcoded user-visible prose "${text}" inside CSS content:`,
            fix: 'Render localized text in Vue templates via i18n instead of CSS content:',
        });
    }

    if (palette22Re) {
        for (const match of clean.matchAll(palette22Re)) {
            findings.push({
                ruleId: 'DS-PALETTE-22',
                file: relFile,
                line: baseLine + lineNumberAt(clean, match.index) - 1,
                reason: `Default Tailwind palette class "${match[0]}" used in CSS`,
                fix: 'Replace with a TouchAI semantic color token',
            });
        }
    }
}

export function runLayerBStaticAudit(projectRoot, manifest, { changedFiles = null } = {}) {
    const rawFindings = [];
    const scopedStyles = {};
    /*
     * Design values written as literals inside a `<style>` block. These are the real debt:
     * they bypass the token layer, and the class-based guards cannot see them. The scoped
     * line count is kept next to it only as a proxy for how hard a file is to migrate.
     */
    const scopedRawValues = {};

    const srcRoot = path.join(projectRoot, DESKTOP_SRC);
    const allowedCssDirs = manifest.allowedCssDirectories ?? ['apps/desktop/src/styles/'];
    const grandfatheredCss = new Set(manifest.grandfatheredCssFiles ?? []);
    const uiLayoutExempt = new Set(manifest.atomicUiLayoutExemptions ?? []);
    const standaloneErrorExempt = manifest.standaloneErrorExemptFiles ?? ['ToolLogContent'];
    const families = (manifest.tailwind22PaletteFamilies ?? []).join('|');
    const palette22Re = families
        ? new RegExp(
              String.raw`(?<![\w-])(?:bg|text|border|ring|fill|stroke|divide|from|to|via)-(?:${families})(?:-\d{2,3})?(?:/\d{1,3})?(?![\w-])`,
              'gu'
          )
        : null;

    const files = listFiles(srcRoot);
    const changedSet = changedFiles ? new Set(changedFiles.map(toPosix)) : null;

    for (const absFile of files) {
        const relFile = toPosix(path.relative(projectRoot, absFile));
        if (changedSet && !changedSet.has(relFile)) continue;

        const ext = path.extname(absFile);
        if (ext === '.css') {
            const inAllowedDir = allowedCssDirs.some((prefix) => relFile.startsWith(prefix));
            if (!inAllowedDir && !grandfatheredCss.has(relFile)) {
                rawFindings.push({
                    ruleId: 'DS-CSS-FILE-BAN',
                    file: relFile,
                    line: 1,
                    reason: `Standalone CSS file outside approved style directories: ${relFile}`,
                    fix: 'Express styling via semantic Tailwind utilities and shared ui/ primitives, or register global bridge styles in apps/desktop/src/styles/',
                });
            }
            const source = fs.readFileSync(absFile, 'utf8');
            const isTokenFile = relFile.startsWith('apps/desktop/src/styles/tokens/');
            const isMotionFile = relFile === 'apps/desktop/src/styles/motion.css';
            if (!isTokenFile) {
                inspectStyleBlock(source, 1, relFile, isMotionFile, rawFindings, palette22Re);
            }
            continue;
        }

        if (ext === '.ts') {
            if (relFile.endsWith('.stories.ts') || relFile.endsWith('.d.ts')) continue;
            const source = fs.readFileSync(absFile, 'utf8');
            const isMotionConfig = relFile === 'apps/desktop/src/config/motion.ts';
            if (!isMotionConfig) {
                for (const match of source.matchAll(/cubic-bezier\s*\([^)]+\)/gu)) {
                    rawFindings.push({
                        ruleId: 'DS-ORPHAN-MOTION',
                        file: relFile,
                        line: lineNumberAt(source, match.index),
                        reason: `Ad-hoc ${match[0]} in script outside config/motion.ts`,
                        fix: 'Import motion curves from apps/desktop/src/config/motion.ts',
                    });
                }
            }
            for (const match of source.matchAll(/getBoundingClientRect\(\)\.width/gu)) {
                rawFindings.push({
                    ruleId: 'DS-ORPHAN-MOTION',
                    file: relFile,
                    line: lineNumberAt(source, match.index),
                    reason: 'Measuring getBoundingClientRect().width risks locking transformed (.t-press) widths',
                    fix: 'Use pure CSS inline-grid stacking for zero-jitter buttons or untransformed offsetWidth',
                });
            }
            for (const match of source.matchAll(FAKE_HAIRLINE_RE)) {
                rawFindings.push({
                    ruleId: 'DS-FAKE-HAIRLINE',
                    file: relFile,
                    line: lineNumberAt(source, match.index),
                    reason: `Fake 1px hairline "${match[0]}"`,
                    fix: 'Use .hairline / .hairline-t|b|l|r / .divide-hairline',
                });
            }
            for (const match of source.matchAll(RAW_SHADOW_RE)) {
                rawFindings.push({
                    ruleId: 'DS-RAW-SHADOW',
                    file: relFile,
                    line: lineNumberAt(source, match.index),
                    reason: `Raw Tailwind shadow "${match[0]}"`,
                    fix: 'Use shadow-control, shadow-popover, or shadow-window',
                });
            }
            continue;
        }

        if (ext !== '.vue') continue;

        const source = fs.readFileSync(absFile, 'utf8');
        const isUiPrimitive = relFile.startsWith('apps/desktop/src/components/ui/');
        const isStandaloneErrorExempt = standaloneErrorExempt.some((token) =>
            relFile.includes(token)
        );

        // Parse <style> blocks
        let totalStyleLines = 0;
        let totalStyleRawValues = 0;
        for (const match of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style[^>]*>/giu)) {
            const body = match[1] ?? '';
            const lines = body
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean).length;
            if (lines > 0) {
                totalStyleLines += lines;
                totalStyleRawValues += countHardcodedStyleValues(body);
                const startLine = lineNumberAt(source, match.index);
                inspectStyleBlock(body, startLine, relFile, false, rawFindings, palette22Re);
            }
        }
        if (totalStyleLines > 0) {
            scopedStyles[relFile] = totalStyleLines;
        }
        if (totalStyleRawValues > 0) {
            scopedRawValues[relFile] = totalStyleRawValues;
        }

        // Parse template AST with vue-eslint-parser (strip <script>/<style> bodies while preserving exact line numbers for speed)
        const templateOnly = source.replace(
            /<(script|style)\b[^>]*>[\s\S]*?<\/\1[^>]*>/giu,
            (block) => block.replace(/[^\n]/gu, ' ')
        );
        let parsed;
        try {
            parsed = vueParser.parseForESLint(templateOnly, {
                filePath: absFile,
                parser: tseslint.parser,
                ecmaVersion: 2022,
                sourceType: 'module',
            });
        } catch {
            continue;
        }

        // Check script-side lock-width & ad-hoc bezier
        for (const match of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script[^>]*>/giu)) {
            const scriptBody = match[1] ?? '';
            const scriptLine = lineNumberAt(source, match.index);
            for (const m of scriptBody.matchAll(/getBoundingClientRect\(\)\.width/gu)) {
                rawFindings.push({
                    ruleId: 'DS-ORPHAN-MOTION',
                    file: relFile,
                    line: scriptLine + lineNumberAt(scriptBody, m.index) - 1,
                    reason: 'Measuring getBoundingClientRect().width risks locking scaled (.t-press) widths',
                    fix: 'Use pure CSS inline-grid stacking for zero-jitter loading/error states or untransformed offsetWidth',
                });
            }
            for (const m of scriptBody.matchAll(/cubic-bezier\s*\([^)]+\)/gu)) {
                rawFindings.push({
                    ruleId: 'DS-ORPHAN-MOTION',
                    file: relFile,
                    line: scriptLine + lineNumberAt(scriptBody, m.index) - 1,
                    reason: `Ad-hoc ${m[0]} in component script`,
                    fix: 'Import motion curves from apps/desktop/src/config/motion.ts or useMotion()',
                });
            }
        }

        const templateBody = parsed.ast.templateBody;
        if (!templateBody) continue;

        const rootElements = (templateBody.children ?? []).filter(
            (child) => child.type === 'VElement'
        );

        // Root margin leak check on atomic components/ui/** primitives
        if (isUiPrimitive && !uiLayoutExempt.has(relFile)) {
            for (const rootEl of rootElements) {
                for (const { text, line } of extractAttrClassStrings(rootEl)) {
                    const match = ROOT_MARGIN_RE.exec(text);
                    if (match) {
                        rawFindings.push({
                            ruleId: 'DS-ROOT-MARGIN-LEAK',
                            file: relFile,
                            line,
                            reason: `Atomic UI primitive declares root external margin "${match[0]}"`,
                            fix: 'Remove root margin from components/ui/ primitives; let parent containers own sibling spacing via gap-*',
                        });
                    }
                }
            }
        }

        walkTemplate(templateBody, (node) => {
            if (node.type === 'VText' && typeof node.value === 'string') {
                if (UI_EMOJI_RE.test(node.value)) {
                    rawFindings.push({
                        ruleId: 'DS-UI-EMOJI',
                        file: relFile,
                        line: node.loc.start.line,
                        reason: `UI emoji detected in template text: "${node.value.trim().slice(0, 24)}"`,
                        fix: 'Replace emoji with an AppIcon component',
                    });
                }
                return;
            }

            if (node.type !== 'VElement') return;
            const rawTag = node.rawName ?? node.name ?? '';
            const tag = rawTag.toLowerCase();

            // Raw native HTML primitives outside components/ui/** (PascalCase <Button>/<Input>/<Select>/<Table> are DS primitives).
            if (!isUiPrimitive && rawTag === tag && RAW_ELEMENTS.has(tag)) {
                rawFindings.push({
                    ruleId: 'DS-RAW-ELEMENT',
                    file: relFile,
                    line: node.loc.start.line,
                    reason: `Raw <${tag}> element used outside apps/desktop/src/components/ui/`,
                    fix: `Reuse the design-system primitive under apps/desktop/src/components/ui/ instead of raw <${tag}>`,
                });
            }

            const classes = extractAttrClassStrings(node);
            const joinedClass = classes.map((c) => c.text).join(' ');

            // Conditional standalone red error line beside controls
            if (
                !isStandaloneErrorExempt &&
                ERROR_TEXT_ELEMENTS.has(tag) &&
                hasConditionalDirective(node) &&
                /\btext-(?:status-danger|text-danger|danger|red-\d{2,3})\b/u.test(joinedClass)
            ) {
                rawFindings.push({
                    ruleId: 'DS-STANDALONE-ERROR-TEXT',
                    file: relFile,
                    line: node.loc.start.line,
                    reason: `Conditional standalone error text <${tag}> with danger color class`,
                    fix: 'Route errors through Button in-place shake/retry (Ch1), FormField icon Tooltip (Ch2A), top-center Sonner (Ch3), or EmptyState/AlertDialog (Ch4)',
                });
            }

            for (const { text, line } of classes) {
                for (const m of text.matchAll(FAKE_HAIRLINE_RE)) {
                    rawFindings.push({
                        ruleId: 'DS-FAKE-HAIRLINE',
                        file: relFile,
                        line,
                        reason: `Fake 1px hairline "${m[0]}"`,
                        fix: 'Use .hairline / .hairline-t|b|l|r / .divide-hairline',
                    });
                }
                for (const m of text.matchAll(RAW_SHADOW_RE)) {
                    rawFindings.push({
                        ruleId: 'DS-RAW-SHADOW',
                        file: relFile,
                        line,
                        reason: `Raw Tailwind shadow "${m[0]}"`,
                        fix: 'Use shadow-control, shadow-popover, or shadow-window',
                    });
                }
                for (const m of text.matchAll(RAW_RADIUS_RE)) {
                    rawFindings.push({
                        ruleId: 'DS-RADIUS-SCALE',
                        file: relFile,
                        line,
                        reason: `Non-semantic radius utility "${m[0]}"`,
                        fix: 'Use the locked radius ladder: rounded-micro, rounded-xs, rounded-badge (6px), rounded-control-sm (8px), rounded-control (10px), rounded-card (12px), rounded-panel (16px), rounded-window (20px)',
                    });
                }
                for (const m of text.matchAll(BOLD_SHIFT_RE)) {
                    rawFindings.push({
                        ruleId: 'DS-BOLD-SHIFT',
                        file: relFile,
                        line,
                        reason: `State-driven bold weight "${m[0]}" causes horizontal layout shift`,
                        fix: 'Keep font-weight constant across inactive/active states and differentiate via surface/ink contrast',
                    });
                }
                for (const m of text.matchAll(IMPORTANT_SPACING_RE)) {
                    rawFindings.push({
                        ruleId: 'DS-ROOT-MARGIN-LEAK',
                        file: relFile,
                        line,
                        reason: `Important spacing override "${m[0]}" indicates a leaking component margin/padding`,
                        fix: 'Fix spacing ownership in the child component instead of overriding with !m-*/!p-*',
                    });
                }
            }
            const staticClass = classes
                .filter((c) => !c.isDynamic)
                .map((c) => c.text)
                .join(' ');
            const dynamicBranches = classes.filter((c) => c.isDynamic);
            const classCandidates =
                dynamicBranches.length > 0
                    ? dynamicBranches.map((branch) => ({
                          text: `${staticClass} ${branch.text}`,
                          line: branch.line,
                      }))
                    : [{ text: staticClass, line: node.loc.start.line }];

            const reportedHeightMismatch = new Set();
            let reportedPillMisuse = false;
            for (const candidate of classCandidates) {
                if (
                    !reportedHeightMismatch.has('tiny') &&
                    TINY_HEIGHT_RE.test(candidate.text) &&
                    OVERSIZED_TINY_RADIUS_RE.test(candidate.text)
                ) {
                    reportedHeightMismatch.add('tiny');
                    const radiusMatch = OVERSIZED_TINY_RADIUS_RE.exec(candidate.text);
                    rawFindings.push({
                        ruleId: 'DS-RADIUS-SCALE',
                        file: relFile,
                        line: candidate.line,
                        reason: `Tiny 20-24px element pairs with oversized "${radiusMatch?.[0]}"`,
                        fix: 'Use rounded-badge (6px) or rounded-xs (4px) on h-5/h-6/size-5/size-6 elements',
                    });
                } else if (
                    !reportedHeightMismatch.has('compact') &&
                    COMPACT_HEIGHT_RE.test(candidate.text) &&
                    OVERSIZED_COMPACT_RADIUS_RE.test(candidate.text)
                ) {
                    reportedHeightMismatch.add('compact');
                    const radiusMatch = OVERSIZED_COMPACT_RADIUS_RE.exec(candidate.text);
                    rawFindings.push({
                        ruleId: 'DS-RADIUS-SCALE',
                        file: relFile,
                        line: candidate.line,
                        reason: `Compact 28-32px element pairs with oversized "${radiusMatch?.[0]}"`,
                        fix: 'Use rounded-control-sm (8px) on h-7/h-8/size-7/size-8 controls',
                    });
                }
                if (
                    !reportedPillMisuse &&
                    /(?<![\w-])rounded-full(?![\w-])/u.test(candidate.text) &&
                    PILL_TEXT_PADDING_RE.test(candidate.text)
                ) {
                    reportedPillMisuse = true;
                    rawFindings.push({
                        ruleId: 'DS-RADIUS-SCALE',
                        file: relFile,
                        line: candidate.line,
                        reason: 'Rectangular text control/badge uses rounded-full with horizontal padding',
                        fix: 'Reserve rounded-full for physical circles/switches/dots; use rounded-badge (6px) for badges or rounded-control-sm (8px) for compact buttons',
                    });
                }
            }
        });
    }

    return { rawFindings, scopedStyles, scopedRawValues };
}

export function auditI18nCopy(projectRoot) {
    const localesDir = path.join(projectRoot, 'apps/desktop/src/i18n');
    if (!fs.existsSync(localesDir)) return [];

    const findings = [];
    const apologyRe = /(?:抱歉|哎呀|请稍后再试|\bSorry\b|\bOops\b|please try again later)/iu;
    const techLeakRe = /\b(?:ETIMEDOUT|ECONNREFUSED|ENOTFOUND|ECONNRESET|SQLITE_|ERR_SSL|TLS_)\w*/u;

    for (const file of listFiles(localesDir)) {
        if (!file.endsWith('.ts')) continue;
        const relFile = toPosix(path.relative(projectRoot, file));
        const source = fs.readFileSync(file, 'utf8');
        const lines = source.split('\n');
        for (let i = 0; i < lines.length; i += 1) {
            const line = lines[i] ?? '';
            const trimmed = line.trim();
            if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
            const ap = apologyRe.exec(line);
            if (ap) {
                findings.push({
                    kind: 'apology-or-filler',
                    file: relFile,
                    line: i + 1,
                    match: ap[0],
                    snippet: trimmed.slice(0, 100),
                });
            }
            const tech = techLeakRe.exec(line);
            if (tech) {
                findings.push({
                    kind: 'technical-jargon',
                    file: relFile,
                    line: i + 1,
                    match: tech[0],
                    snippet: trimmed.slice(0, 100),
                });
            }
        }
    }
    return findings;
}
