// Copyright (c) 2026. 千诚. Licensed under GPL v3

import fs from 'node:fs';
import path from 'node:path';

import { syncDesignTokens } from './sync.mjs';

const PRIMITIVE_CSS = 'apps/desktop/src/styles/tokens/primitive.css';
const SEMANTIC_CSS = 'apps/desktop/src/styles/tokens/semantic.css';
const RUST_WINDOW_MOD = 'apps/desktop/src-tauri/src/core/window/mod.rs';
const RUST_SEARCH_HOST = 'apps/desktop/src-tauri/src/core/window/search_host.rs';
const TS_SEARCH_REGIONS = 'apps/desktop/src/views/SearchView/searchWindowRegions.ts';
const TS_SEARCH_SIZING = 'apps/desktop/src/views/SearchView/windowSizing.ts';

const SHADOW_ALPHA_CEILING = 0.09;
const LEGACY_SHADOW_SIGNATURES = ['15 23 42', '15, 23, 42', '74 64 57', '74, 64, 57'];

function stripCssComments(source) {
    return source.replace(/\/\*[\s\S]*?\*\//gu, '');
}

function stripDarkAndMediaBlocks(source) {
    // Strip dark theme overrides and media queries when extracting the default light @theme map.
    return source
        .replace(/:root\[data-theme=['"]dark['"]\]\s*\{[\s\S]*?\n\}/gu, (m) =>
            m.replace(/[^\n]/gu, ' ')
        )
        .replace(/@media\b[^{]*\{(?:[^{}]*\{[^{}]*\})*[^}]*\}/gu, (m) => m.replace(/[^\n]/gu, ' '));
}

export function parseCssTokenMap(source) {
    const clean = stripDarkAndMediaBlocks(stripCssComments(source));
    const map = new Map();
    const declPattern = /^\s*(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/gmu;
    let match = declPattern.exec(clean);
    while (match !== null) {
        const name = match[1];
        const value = (match[2] ?? '').replace(/\s+/gu, ' ').trim();
        const line = clean.slice(0, match.index).split('\n').length;
        if (name) {
            map.set(name, { value, line });
        }
        match = declPattern.exec(clean);
    }
    return map;
}

export function resolveTokenValue(name, map, depth = 0) {
    if (depth > 10) return null;
    const entry = map.get(name);
    if (!entry) return null;
    const raw = entry.value;
    const exactVar = /^var\(\s*(--[a-zA-Z0-9-]+)\s*\)$/u.exec(raw);
    if (exactVar?.[1]) {
        return resolveTokenValue(exactVar[1], map, depth + 1);
    }
    // Expand inline var(...) references inside composite values (shadows, color-mix).
    return raw.replace(/var\(\s*(--[a-zA-Z0-9-]+)\s*\)/gu, (full, ref) => {
        const resolved = resolveTokenValue(ref, map, depth + 1);
        return resolved ?? full;
    });
}

function parseColorRgb(value) {
    if (!value) return null;
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/iu.exec(value.trim());
    if (hex?.[1]) {
        const h =
            hex[1].length === 3
                ? hex[1]
                      .split('')
                      .map((c) => c + c)
                      .join('')
                : hex[1];
        return {
            r: Number.parseInt(h.slice(0, 2), 16),
            g: Number.parseInt(h.slice(2, 4), 16),
            b: Number.parseInt(h.slice(4, 6), 16),
            a: 1,
        };
    }

    const rgbSlash =
        /^rgba?\(\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?%?))?\s*\)$/iu.exec(
            value.trim()
        );
    if (rgbSlash) {
        const alphaRaw = rgbSlash[4];
        const a = alphaRaw
            ? alphaRaw.endsWith('%')
                ? Number.parseFloat(alphaRaw) / 100
                : Number.parseFloat(alphaRaw)
            : 1;
        return {
            r: Number.parseFloat(rgbSlash[1]),
            g: Number.parseFloat(rgbSlash[2]),
            b: Number.parseFloat(rgbSlash[3]),
            a,
        };
    }

    const rgbaComma =
        /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)$/iu.exec(
            value.trim()
        );
    if (rgbaComma) {
        return {
            r: Number.parseFloat(rgbaComma[1]),
            g: Number.parseFloat(rgbaComma[2]),
            b: Number.parseFloat(rgbaComma[3]),
            a: rgbaComma[4] !== undefined ? Number.parseFloat(rgbaComma[4]) : 1,
        };
    }

    const colorMix =
        /^color-mix\(\s*in\s+srgb\s*,\s*(.+?)\s+(\d+(?:\.\d+)?)%\s*,\s*transparent\s*\)$/iu.exec(
            value.trim()
        );
    if (colorMix?.[1] && colorMix[2]) {
        const base = parseColorRgb(colorMix[1]);
        if (base) {
            return { ...base, a: (base.a * Number.parseFloat(colorMix[2])) / 100 };
        }
    }

    return null;
}

function compositeOver(fg, bg) {
    const a = Math.max(0, Math.min(1, fg.a));
    return {
        r: fg.r * a + bg.r * (1 - a),
        g: fg.g * a + bg.g * (1 - a),
        b: fg.b * a + bg.b * (1 - a),
        a: 1,
    };
}

function relativeLuminance({ r, g, b }) {
    const channel = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(fgRaw, bgRaw) {
    const fg = parseColorRgb(fgRaw);
    const bg = parseColorRgb(bgRaw);
    if (!fg || !bg) return null;
    const effectiveFg = fg.a < 1 ? compositeOver(fg, bg) : fg;
    const l1 = relativeLuminance(effectiveFg);
    const l2 = relativeLuminance(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractShadowAlphas(shadowValue) {
    const alphas = [];
    for (const match of shadowValue.matchAll(/rgb\([^)]*\/\s*(\d+(?:\.\d+)?%?)\s*\)/giu)) {
        const raw = match[1] ?? '';
        const val = raw.endsWith('%') ? Number.parseFloat(raw) / 100 : Number.parseFloat(raw);
        if (Number.isFinite(val)) alphas.push(val);
    }
    for (const match of shadowValue.matchAll(
        /rgba\(\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*(\d+(?:\.\d+)?)\s*\)/giu
    )) {
        const val = Number.parseFloat(match[1] ?? '');
        if (Number.isFinite(val)) alphas.push(val);
    }
    for (const match of shadowValue.matchAll(
        /color-mix\(\s*in\s+srgb\s*,[^,]+?\s+(\d+(?:\.\d+)?)%\s*,\s*transparent\s*\)/giu
    )) {
        const val = Number.parseFloat(match[1] ?? '') / 100;
        if (Number.isFinite(val)) alphas.push(val);
    }
    return alphas;
}

function parseNumericConstant(filePath, pattern) {
    if (!fs.existsSync(filePath)) return null;
    const source = fs.readFileSync(filePath, 'utf8');
    const match = pattern.exec(source);
    if (!match?.[1]) return null;
    const line = source.slice(0, match.index).split('\n').length;
    return { value: Number.parseFloat(match[1]), line };
}

export function runLayerAChecks(projectRoot, baseline) {
    const findings = [];
    const weakContrastReport = [];
    const legacyShadowsReport = [];

    const primitiveAbs = path.join(projectRoot, PRIMITIVE_CSS);
    const semanticAbs = path.join(projectRoot, SEMANTIC_CSS);
    const primitiveTokens = fs.existsSync(primitiveAbs)
        ? parseCssTokenMap(fs.readFileSync(primitiveAbs, 'utf8'))
        : new Map();
    const semanticTokens = fs.existsSync(semanticAbs)
        ? parseCssTokenMap(fs.readFileSync(semanticAbs, 'utf8'))
        : new Map();

    const allTokens = new Map([...primitiveTokens, ...semanticTokens]);
    const tokenOrigin = new Map();
    for (const [k, v] of primitiveTokens) tokenOrigin.set(k, { file: PRIMITIVE_CSS, line: v.line });
    for (const [k, v] of semanticTokens) tokenOrigin.set(k, { file: SEMANTIC_CSS, line: v.line });

    const grandfatheredContrast = new Set(baseline?.layerA?.weakContrastPairs ?? []);
    const grandfatheredShadows = new Set(baseline?.layerA?.legacyShadows ?? []);

    // 1. WCAG 2.1 AA contrast matrix across text & status roles vs neutral/status surfaces
    const textRoles = [
        '--color-text-heading',
        '--color-text-primary',
        '--color-text-secondary',
        '--color-text-tertiary',
    ];
    const neutralSurfaces = [
        '--color-canvas',
        '--color-surface-sunken',
        '--color-surface-selected',
    ];
    const pairs = [];
    for (const fg of textRoles) {
        for (const bg of neutralSurfaces) {
            pairs.push({ fg, bg, floor: 4.5 });
        }
    }
    for (const status of ['running', 'success', 'warning', 'danger']) {
        const fg = `--color-status-${status}`;
        pairs.push({ fg, bg: '--color-canvas', floor: 4.5 });
        pairs.push({ fg, bg: '--color-surface-sunken', floor: 4.5 });
        pairs.push({ fg, bg: `--color-status-${status}-surface`, floor: 4.5 });
    }

    for (const { fg, bg, floor } of pairs) {
        const fgVal = resolveTokenValue(fg, allTokens);
        const bgVal = resolveTokenValue(bg, allTokens);
        if (!fgVal || !bgVal) continue;
        const ratio = contrastRatio(fgVal, bgVal);
        if (ratio === null) continue;
        if (ratio < floor) {
            const pairKey = `${fg}@${bg}`;
            weakContrastReport.push({
                pair: pairKey,
                fg: fgVal,
                bg: bgVal,
                ratio: Number(ratio.toFixed(2)),
                floor,
            });
            const origin = tokenOrigin.get(fg) ?? { file: SEMANTIC_CSS, line: 1 };
            const isGrandfathered = grandfatheredContrast.has(pairKey);
            findings.push({
                layer: 'A',
                ruleId: 'DS-CONTRAST-AA',
                severity: isGrandfathered ? 'grandfathered' : 'error',
                file: origin.file,
                line: origin.line,
                key: pairKey,
                reason: `${fg} (${fgVal}) on ${bg} (${bgVal}) has contrast ${ratio.toFixed(2)}:1 (< ${floor}:1 WCAG AA)`,
                fix: `Darken ${fg} or lighten ${bg} until contrast >= ${floor}:1`,
            });
        }
    }

    // 2. Whisper Shadow ceiling & cool-slate / legacy-brown ban
    for (const [name] of allTokens) {
        if (!name.startsWith('--shadow-')) continue;
        const resolved = resolveTokenValue(name, allTokens);
        if (!resolved || resolved === 'none' || resolved === '0 0 transparent') continue;
        const hasLegacyHue = LEGACY_SHADOW_SIGNATURES.some((sig) => resolved.includes(sig));
        const maxAlpha = Math.max(0, ...extractShadowAlphas(resolved));
        if (hasLegacyHue || maxAlpha > SHADOW_ALPHA_CEILING) {
            legacyShadowsReport.push({
                token: name,
                maxAlpha: Number(maxAlpha.toFixed(3)),
                hasLegacyHue,
            });
            const origin = tokenOrigin.get(name) ?? { file: PRIMITIVE_CSS, line: 1 };
            const isGrandfathered = grandfatheredShadows.has(name);
            findings.push({
                layer: 'A',
                ruleId: 'DS-SHADOW-CEILING',
                severity: isGrandfathered ? 'grandfathered' : 'error',
                file: origin.file,
                line: origin.line,
                key: name,
                reason: hasLegacyHue
                    ? `${name} uses banned legacy shadow RGB (slate/brown) instead of warm charcoal rgb(33 32 28 / ...)`
                    : `${name} exceeds Whisper Shadow light alpha ceiling (${maxAlpha.toFixed(2)} > ${SHADOW_ALPHA_CEILING})`,
                fix: 'Use warm charcoal rgb(33 32 28 / ...) with single-layer alpha <= 0.08 + hairline edge',
            });
        }
    }

    // 3. Z-Index layering invariant (popover must outrank modal so Selects inside Dialogs stay clickable)
    const zModal = Number.parseInt(resolveTokenValue('--z-modal', allTokens) ?? '', 10);
    const zPopover = Number.parseInt(resolveTokenValue('--z-popover', allTokens) ?? '', 10);
    if (Number.isFinite(zModal) && Number.isFinite(zPopover) && zPopover <= zModal) {
        const origin = tokenOrigin.get('--z-popover') ?? { file: SEMANTIC_CSS, line: 1 };
        findings.push({
            layer: 'A',
            ruleId: 'DS-ZINDEX-ORDER',
            severity: 'error',
            file: origin.file,
            line: origin.line,
            reason: `--z-popover (${zPopover}) must be strictly greater than --z-modal (${zModal})`,
            fix: 'Set --z-modal: 50 and --z-popover: 60 so portalled Selects/Menus stay clickable inside Dialogs',
        });
    }

    // 4. Rust <-> CSS/TS native window geometry cross-checks
    const cssGutterRaw = resolveTokenValue('--spacing-window-gutter', allTokens);
    const cssGutter = cssGutterRaw ? Number.parseFloat(cssGutterRaw) : null;
    const rustGutter = parseNumericConstant(
        path.join(projectRoot, RUST_WINDOW_MOD),
        /const\s+WINDOW_SHADOW_GUTTER\s*:\s*f64\s*=\s*(\d+(?:\.\d+)?)/u
    );
    if (cssGutter !== null && rustGutter !== null && cssGutter !== rustGutter.value) {
        const origin = tokenOrigin.get('--spacing-window-gutter') ?? {
            file: PRIMITIVE_CSS,
            line: 1,
        };
        findings.push({
            layer: 'A',
            ruleId: 'DS-RUST-WINDOW-GUTTER',
            severity: 'error',
            file: origin.file,
            line: origin.line,
            reason: `--spacing-window-gutter (${cssGutter}px) diverges from Rust WINDOW_SHADOW_GUTTER (${rustGutter.value}) in ${RUST_WINDOW_MOD}:${rustGutter.line}`,
            fix: 'Keep CSS --spacing-window-gutter and Rust WINDOW_SHADOW_GUTTER numerically identical',
        });
    }

    const tsOutset = parseNumericConstant(
        path.join(projectRoot, TS_SEARCH_REGIONS),
        /export\s+const\s+SEARCH_WINDOW_VISUAL_OUTSET\s*=\s*(\d+(?:\.\d+)?)/u
    );
    const rustOutset = parseNumericConstant(
        path.join(projectRoot, RUST_SEARCH_HOST),
        /const\s+SEARCH_HOST_VISUAL_OUTSET_LOGICAL\s*:\s*f64\s*=\s*(\d+(?:\.\d+)?)/u
    );
    if (tsOutset !== null && rustOutset !== null && tsOutset.value !== rustOutset.value) {
        findings.push({
            layer: 'A',
            ruleId: 'DS-RUST-WINDOW-GUTTER',
            severity: 'error',
            file: TS_SEARCH_REGIONS,
            line: tsOutset.line,
            reason: `SEARCH_WINDOW_VISUAL_OUTSET (${tsOutset.value}) diverges from Rust SEARCH_HOST_VISUAL_OUTSET_LOGICAL (${rustOutset.value})`,
            fix: 'Keep TS SEARCH_WINDOW_VISUAL_OUTSET synchronized with Rust SEARCH_HOST_VISUAL_OUTSET_LOGICAL',
        });
    }

    const tsTopInset = parseNumericConstant(
        path.join(projectRoot, TS_SEARCH_SIZING),
        /export\s+const\s+SEARCH_WINDOW_TOP_INSET\s*=\s*(\d+(?:\.\d+)?)/u
    );
    const rustTopInset = parseNumericConstant(
        path.join(projectRoot, RUST_SEARCH_HOST),
        /const\s+SEARCH_HOST_TOP_INSET_PHYSICAL\s*:\s*i32\s*=\s*(\d+)/u
    );
    if (tsTopInset !== null && rustTopInset !== null && tsTopInset.value !== rustTopInset.value) {
        findings.push({
            layer: 'A',
            ruleId: 'DS-RUST-WINDOW-GUTTER',
            severity: 'error',
            file: TS_SEARCH_SIZING,
            line: tsTopInset.line,
            reason: `SEARCH_WINDOW_TOP_INSET (${tsTopInset.value}) diverges from Rust SEARCH_HOST_TOP_INSET_PHYSICAL (${rustTopInset.value})`,
            fix: 'Keep TS SEARCH_WINDOW_TOP_INSET synchronized with Rust SEARCH_HOST_TOP_INSET_PHYSICAL',
        });
    }

    // 5. Generated token sync check (read-only)
    const syncResult = syncDesignTokens(projectRoot, { checkOnly: true });
    if (!syncResult.synced) {
        findings.push({
            layer: 'A',
            ruleId: 'DS-TOKEN-SYNC',
            severity: 'error',
            file: syncResult.file,
            line: 1,
            reason: `${syncResult.file} is out of sync with apps/desktop/src/styles/tokens/*.css`,
            fix: 'Run `pnpm design:sync` and commit the regenerated file',
        });
    }

    return {
        findings,
        weakContrastReport: weakContrastReport.sort((a, b) => a.ratio - b.ratio),
        legacyShadowsReport: legacyShadowsReport.sort((a, b) => a.token.localeCompare(b.token)),
    };
}
