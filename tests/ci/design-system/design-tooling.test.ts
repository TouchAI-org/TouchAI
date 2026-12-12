// Copyright (c) 2026. 千诚. Licensed under GPL v3.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(testDirectory, '../../..');
const cliPath = resolve(repositoryRoot, 'tooling/design/cli.mjs');

const tempDirs: string[] = [];

function createFixtureProject(overrides: Record<string, string> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'touchai-design-fixture-'));
    tempDirs.push(dir);

    const defaults: Record<string, string> = {
        'tooling/design/manifest.json': JSON.stringify(
            {
                version: 1,
                componentClassWhitelist: {
                    core: ['^hairline(?:-[trbl])?$', '^divide-hairline$', '^t-.*$'],
                    legacy: [],
                },
                allowedCssDirectories: ['apps/desktop/src/styles/'],
                grandfatheredCssFiles: [],
                atomicUiLayoutExemptions: [],
                standaloneErrorExemptFiles: ['ToolLogContent'],
                spacingExemptPrefixes: [
                    '--space-optical-',
                    '--reading-rhythm-',
                    '--control-height-',
                ],
            },
            null,
            4
        ),
        'tooling/design/debt-baseline.json': JSON.stringify(
            {
                version: 1,
                layerA: {
                    weakContrastPairs: [],
                    legacyShadows: [],
                },
                layerB: {
                    counts: {},
                    scopedRawValues: {},
                    scopedStyles: {},
                },
            },
            null,
            4
        ),
        'apps/desktop/src/styles/tokens/primitive.css': [
            '@theme {',
            '    --color-ui-0: #ffffff;',
            '    --color-ui-50: #fbfbfa;',
            '    --color-ui-200: #f3f2ee;',
            '    --color-ui-400: #eae9e4;',
            '    --color-ink-800: #21201c;',
            '    --color-ink-700: #30302e;',
            '    --color-ink-500: #666560;',
            '    --color-danger-600: #9a3d26;',
            '    --text-compact: 13px;',
            '    --radius-control: 0.625rem;',
            '    --radius-card: 0.75rem;',
            '    --spacing-window-gutter: 24px;',
            '    --shadow-control: 0 1px 2px rgb(33 32 28 / 0.04);',
            '}',
            '',
        ].join('\n'),
        'apps/desktop/src/styles/tokens/semantic.css': [
            '@theme {',
            '    --color-canvas: var(--color-ui-50);',
            '    --color-surface-sunken: var(--color-ui-200);',
            '    --color-surface-selected: var(--color-ui-400);',
            '    --color-text-heading: var(--color-ink-800);',
            '    --color-text-primary: var(--color-ink-700);',
            '    --color-text-tertiary: var(--color-ink-500);',
            '    --color-status-danger: var(--color-danger-600);',
            '    --z-modal: 50;',
            '    --z-popover: 60;',
            '}',
            '',
        ].join('\n'),
        'apps/desktop/src/styles/motion.css': [
            '@keyframes t-spin {',
            '    to { transform: rotate(360deg); }',
            '}',
            '',
        ].join('\n'),
        'apps/desktop/src-tauri/src/core/window/mod.rs':
            'pub(crate) const WINDOW_SHADOW_GUTTER: f64 = 24.0;\n',
        'apps/desktop/src-tauri/src/core/window/search_host.rs': [
            'pub const SEARCH_HOST_VISUAL_OUTSET_LOGICAL: f64 = 96.0;',
            'pub const SEARCH_HOST_TOP_INSET_PHYSICAL: i32 = 96;',
            '',
        ].join('\n'),
        'apps/desktop/src/views/SearchView/searchWindowRegions.ts':
            'export const SEARCH_WINDOW_VISUAL_OUTSET = 96;\n',
        'apps/desktop/src/views/SearchView/windowSizing.ts':
            'export const SEARCH_WINDOW_TOP_INSET = 96;\n',
        'apps/desktop/src/components/ui/button/Button.vue': [
            '<template>',
            '    <button class="rounded-control bg-canvas text-text-primary">Save</button>',
            '</template>',
            '',
        ].join('\n'),
        'apps/desktop/src/i18n/locales/en-US.ts':
            "export default { common: { save: 'Save', retry: 'Retry' } };\n",
    };

    const files = { ...defaults, ...overrides };
    for (const [relativePath, content] of Object.entries(files)) {
        const fullPath = join(dir, relativePath);
        mkdirSync(dirname(fullPath), { recursive: true });
        writeFileSync(fullPath, content, 'utf8');
    }

    // Pre-sync generated token module unless overridden by the test.
    if (!('apps/desktop/src/lib/designTokens.generated.ts' in overrides) && existsSync(cliPath)) {
        spawnSync(process.execPath, [cliPath, 'sync', '--root', dir], { encoding: 'utf8' });
    }

    return dir;
}

function runCli(args: string[]) {
    const result = spawnSync(process.execPath, [cliPath, ...args], {
        cwd: repositoryRoot,
        encoding: 'utf8',
        windowsHide: true,
    });

    if (result.error) {
        throw result.error;
    }

    return {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
        output: `${result.stdout}${result.stderr}`,
    };
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop();
        if (dir) {
            rmSync(dir, { recursive: true, force: true });
        }
    }
});

describe('user validates design-system contracts with the unified CLI', () => {
    vi.setConfig({ testTimeout: 30_000 });

    it('user given a clean project when running design check then sees exit code 0', () => {
        const dir = createFixtureProject();
        const result = runCli(['check', '--root', dir, '--json']);

        expect(result.status).toBe(0);
        const payload = JSON.parse(result.stdout);
        expect(payload.status).toBe('clear');
        expect(payload.errors).toEqual([]);
    });

    it('user given a sub-AA contrast token when running design check then sees Layer A block the change', () => {
        const dir = createFixtureProject({
            'apps/desktop/src/styles/tokens/primitive.css': [
                '@theme {',
                '    --color-ui-0: #ffffff;',
                '    --color-ui-50: #fbfbfa;',
                '    --color-ui-200: #f3f2ee;',
                '    --color-ui-400: #eae9e4;',
                '    --color-ink-800: #21201c;',
                '    --color-ink-700: #30302e;',
                '    --color-ink-500: #c8c7c2;',
                '    --color-danger-600: #9a3d26;',
                '    --text-compact: 13px;',
                '    --radius-control: 0.625rem;',
                '    --spacing-window-gutter: 24px;',
                '    --shadow-control: 0 1px 2px rgb(33 32 28 / 0.04);',
                '}',
                '',
            ].join('\n'),
        });
        const result = runCli(['check', '--root', dir, '--json']);

        expect(result.status).toBe(2);
        const payload = JSON.parse(result.stdout);
        expect(payload.errors.some((e: { ruleId: string }) => e.ruleId === 'DS-CONTRAST-AA')).toBe(
            true
        );
    });

    it('user given a heavy or cool-slate shadow token when running design check then sees Whisper Shadow guard block it', () => {
        const dir = createFixtureProject({
            'apps/desktop/src/styles/tokens/primitive.css': [
                '@theme {',
                '    --color-ui-0: #ffffff;',
                '    --color-ui-50: #fbfbfa;',
                '    --color-ui-200: #f3f2ee;',
                '    --color-ui-400: #eae9e4;',
                '    --color-ink-800: #21201c;',
                '    --color-ink-700: #30302e;',
                '    --color-ink-500: #666560;',
                '    --color-danger-600: #9a3d26;',
                '    --text-compact: 13px;',
                '    --radius-control: 0.625rem;',
                '    --spacing-window-gutter: 24px;',
                '    --shadow-card-bad: 0 12px 32px rgb(15 23 42 / 0.25);',
                '}',
                '',
            ].join('\n'),
        });
        const result = runCli(['check', '--root', dir, '--json']);

        expect(result.status).toBe(2);
        const payload = JSON.parse(result.stdout);
        expect(
            payload.errors.some((e: { ruleId: string }) => e.ruleId === 'DS-SHADOW-CEILING')
        ).toBe(true);
    });

    it('user given popover z-index below modal when running design check then sees z-index layering failure', () => {
        const dir = createFixtureProject({
            'apps/desktop/src/styles/tokens/semantic.css': [
                '@theme {',
                '    --color-canvas: var(--color-ui-50);',
                '    --color-surface-sunken: var(--color-ui-200);',
                '    --color-surface-selected: var(--color-ui-400);',
                '    --color-text-heading: var(--color-ink-800);',
                '    --color-text-primary: var(--color-ink-700);',
                '    --color-text-tertiary: var(--color-ink-500);',
                '    --color-status-danger: var(--color-danger-600);',
                '    --z-modal: 60;',
                '    --z-popover: 40;',
                '}',
                '',
            ].join('\n'),
        });
        const result = runCli(['check', '--root', dir, '--json']);

        expect(result.status).toBe(2);
        const payload = JSON.parse(result.stdout);
        expect(payload.errors.some((e: { ruleId: string }) => e.ruleId === 'DS-ZINDEX-ORDER')).toBe(
            true
        );
    });

    it('user given mismatched Rust and CSS window gutters when running design check then sees cross-layer failure', () => {
        const dir = createFixtureProject({
            'apps/desktop/src-tauri/src/core/window/mod.rs':
                'pub(crate) const WINDOW_SHADOW_GUTTER: f64 = 32.0;\n',
        });
        const result = runCli(['check', '--root', dir, '--json']);

        expect(result.status).toBe(2);
        const payload = JSON.parse(result.stdout);
        expect(
            payload.errors.some((e: { ruleId: string }) => e.ruleId === 'DS-RUST-WINDOW-GUTTER')
        ).toBe(true);
    });

    it('user given rogue view styling, raw elements, standalone red errors, or fake hairlines when running design check then sees exact actionable diagnostics', () => {
        const dir = createFixtureProject({
            'apps/desktop/src/views/DemoView/rogue.css': '.bad { border-color: #ff0000; }\n',
            'apps/desktop/src/views/DemoView/Demo.vue': [
                '<template>',
                '    <div class="border border-hairline shadow-lg">',
                '        <button class="aria-checked:font-bold">Click</button>',
                '        <p v-if="err" class="text-status-danger">{{ err }}</p>',
                '        <span>🚀</span>',
                '    </div>',
                '</template>',
                '<script setup lang="ts">',
                'const err = "boom";',
                'const lock = (el: HTMLElement) => el.getBoundingClientRect().width;',
                '</script>',
                '<style scoped>',
                '@keyframes rogue-spin { to { transform: rotate(360deg); } }',
                '.x { transition: all 200ms cubic-bezier(0.2, 0.8, 0.2, 1); }',
                '</style>',
                '',
            ].join('\n'),
            'apps/desktop/src/components/ui/bad-input/BadInput.vue': [
                '<template>',
                '    <input class="mt-2 !p-0" />',
                '</template>',
                '',
            ].join('\n'),
        });

        const result = runCli(['check', '--root', dir, '--json']);
        expect(result.status).toBe(2);
        const payload = JSON.parse(result.stdout);
        const ruleIds = new Set(payload.errors.map((e: { ruleId: string }) => e.ruleId));

        expect(ruleIds.has('DS-CSS-FILE-BAN')).toBe(true);
        expect(ruleIds.has('DS-SCOPED-RAW-VALUE-RATCHET')).toBe(true);
        expect(ruleIds.has('DS-RAW-ELEMENT')).toBe(true);
        expect(ruleIds.has('DS-STANDALONE-ERROR-TEXT')).toBe(true);
        expect(ruleIds.has('DS-FAKE-HAIRLINE')).toBe(true);
        expect(ruleIds.has('DS-RAW-SHADOW')).toBe(true);
        expect(ruleIds.has('DS-ORPHAN-MOTION')).toBe(true);
        expect(ruleIds.has('DS-ROOT-MARGIN-LEAK')).toBe(true);
        expect(ruleIds.has('DS-BOLD-SHIFT')).toBe(true);
        expect(ruleIds.has('DS-UI-EMOJI')).toBe(true);

        const human = runCli(['check', '--root', dir]);
        expect(human.status).toBe(2);
        expect(human.output).toMatch(/\[DS-STANDALONE-ERROR-TEXT\] .*Demo\.vue:\d+ \| .+ \| .+/);
    });

    it('user given grandfathered debt in baseline when keeping count steady then passes while growing debt fails', () => {
        const dir = createFixtureProject({
            'apps/desktop/src/views/LegacyView/Legacy.vue': [
                '<template>',
                '    <button>Legacy</button>',
                '</template>',
                '',
            ].join('\n'),
            'tooling/design/debt-baseline.json': JSON.stringify(
                {
                    version: 1,
                    layerA: { weakContrastPairs: [], legacyShadows: [] },
                    layerB: {
                        counts: {
                            'DS-RAW-ELEMENT::apps/desktop/src/views/LegacyView/Legacy.vue': 1,
                        },
                        scopedStyles: {},
                    },
                },
                null,
                4
            ),
        });

        const steady = runCli(['check', '--root', dir, '--json']);
        expect(steady.status).toBe(0);
        const steadyPayload = JSON.parse(steady.stdout);
        expect(steadyPayload.grandfatheredCount).toBe(1);

        // Growing debt in the same file must immediately block.
        writeFileSync(
            join(dir, 'apps/desktop/src/views/LegacyView/Legacy.vue'),
            '<template>\n    <button>Legacy</button>\n    <button>New</button>\n</template>\n',
            'utf8'
        );
        const regressed = runCli(['check', '--root', dir, '--json']);
        expect(regressed.status).toBe(2);
    });

    it('user given a selector id or a gradient argument when counting style literals then sees only the declaration colour counted', () => {
        const dir = createFixtureProject({
            'apps/desktop/src/views/DeepView/Deep.vue': [
                '<template>',
                '    <div class="frame" />',
                '</template>',
                '<style scoped>',
                '#abc:hover {',
                '    color: var(--color-text-primary);',
                '}',
                '.frame {',
                '    background-image: linear-gradient(#fff, var(--color-canvas));',
                '}',
                '</style>',
                '',
            ].join('\n'),
        });

        // One literal (`#fff`) lives in a declaration; the selector id and the `:hover`
        // prelude are structure. The fixture baseline allows zero, so a single count blocks.
        const result = runCli(['check', '--root', dir, '--json']);
        expect(result.status).toBe(2);
        const errors = JSON.parse(result.stdout).errors as Array<{
            ruleId: string;
            reason: string;
        }>;
        const ratchet = errors.find((e) => e.ruleId === 'DS-SCOPED-RAW-VALUE-RATCHET');
        expect(ratchet?.reason).toContain('1 literal values');
    });

    it('user given structural scoped CSS without literals when running design check then sees no ratchet failure, while literal design values are blocked', () => {
        const structural = createFixtureProject({
            'apps/desktop/src/views/DeepView/Deep.vue': [
                '<template>',
                '    <div class="frame" />',
                '</template>',
                '<style scoped>',
                '.frame :deep(.viewport) {',
                '    padding-inline: max(var(--spacing), 10%);',
                '}',
                '.frame::before {',
                "    content: '';",
                '    border-radius: calc(var(--radius-card) - var(--stroke-hairline));',
                '}',
                '@media (prefers-contrast: more) {',
                '    .frame { outline-color: var(--color-focus); }',
                '}',
                '</style>',
                '',
            ].join('\n'),
        });

        const structuralResult = runCli(['check', '--root', structural, '--json']);
        expect(structuralResult.status).toBe(0);

        const literal = createFixtureProject({
            'apps/desktop/src/views/DeepView/Deep.vue': [
                '<template>',
                '    <div class="frame" />',
                '</template>',
                '<style scoped>',
                '.frame {',
                '    color: #ff0000;',
                '    padding: 13px;',
                '    transition: color 200ms;',
                '}',
                '</style>',
                '',
            ].join('\n'),
        });

        const literalResult = runCli(['check', '--root', literal, '--json']);
        expect(literalResult.status).toBe(2);
        const ruleIds = new Set(
            JSON.parse(literalResult.stdout).errors.map((e: { ruleId: string }) => e.ruleId)
        );
        expect(ruleIds.has('DS-SCOPED-RAW-VALUE-RATCHET')).toBe(true);
    });

    it('user given stale generated token file when running sync --check then sees failure without modifying files', () => {
        const dir = createFixtureProject({
            'apps/desktop/src/lib/designTokens.generated.ts':
                '// stale\nexport const CUSTOM_COLORS = [];\n',
        });

        const checkBefore = runCli(['sync', '--check', '--root', dir]);
        expect(checkBefore.status).toBe(2);
        expect(
            readFileSync(join(dir, 'apps/desktop/src/lib/designTokens.generated.ts'), 'utf8')
        ).toContain('// stale');

        const synced = runCli(['sync', '--root', dir]);
        expect(synced.status).toBe(0);

        const checkAfter = runCli(['sync', '--check', '--root', dir]);
        expect(checkAfter.status).toBe(0);
    });

    it('user running design doctor on fixture with apology and tech-error i18n strings then sees structured copy warnings', () => {
        const dir = createFixtureProject({
            'apps/desktop/src/i18n/locales/zh-CN.ts':
                "export default { errors: { net: '抱歉，发生 ETIMEDOUT 错误请稍后再试' } };\n",
        });

        const doctor = runCli(['doctor', '--root', dir, '--json']);
        expect(doctor.status).toBe(0);
        const report = JSON.parse(doctor.stdout);
        expect(report.i18nCopyAudit.length).toBeGreaterThan(0);
    });

    it('user given PascalCase UI primitives when running design check then sees zero raw-element false positives while raw HTML tags fail', () => {
        const cleanDir = createFixtureProject({
            'apps/desktop/src/views/DemoView/CleanPrimitives.vue': [
                '<template>',
                '    <div>',
                '        <Button>Save</Button>',
                '        <Input />',
                '        <Select />',
                '        <Table />',
                '    </div>',
                '</template>',
                '',
            ].join('\n'),
        });

        const cleanResult = runCli(['check', '--root', cleanDir, '--json']);
        expect(cleanResult.status).toBe(0);
        const cleanPayload = JSON.parse(cleanResult.stdout);
        expect(
            cleanPayload.errors.some((e: { ruleId: string }) => e.ruleId === 'DS-RAW-ELEMENT')
        ).toBe(false);

        const rawDir = createFixtureProject({
            'apps/desktop/src/views/DemoView/RawTags.vue': [
                '<template>',
                '    <div>',
                '        <button>Save</button>',
                '        <input />',
                '        <table />',
                '    </div>',
                '</template>',
                '',
            ].join('\n'),
        });

        const rawResult = runCli(['check', '--root', rawDir, '--json']);
        expect(rawResult.status).toBe(2);
        const rawPayload = JSON.parse(rawResult.stdout);
        const rawErrors = rawPayload.errors.filter(
            (e: { ruleId: string }) => e.ruleId === 'DS-RAW-ELEMENT'
        );
        expect(rawErrors).toHaveLength(3);
    });

    it('user given mismatched height/radius pairings, legacy rounded utilities, or pill-shaped text badges when running design check then sees DS-RADIUS-SCALE block them', () => {
        const cleanDir = createFixtureProject({
            'apps/desktop/src/views/DemoView/CleanRadius.vue': [
                '<template>',
                '    <div class="rounded-card p-4">',
                '        <span class="rounded-badge px-2 py-0.5">Tag</span>',
                '        <span class="size-2 rounded-full" />',
                '        <Button size="sm" class="h-7 rounded-control-sm px-3">Compact</Button>',
                '        <Button class="h-9 rounded-control px-4">Standard</Button>',
                '    </div>',
                '</template>',
                '',
            ].join('\n'),
        });

        const cleanResult = runCli(['check', '--root', cleanDir, '--json']);
        expect(cleanResult.status).toBe(0);
        const cleanPayload = JSON.parse(cleanResult.stdout);
        expect(
            cleanPayload.errors.some((e: { ruleId: string }) => e.ruleId === 'DS-RADIUS-SCALE')
        ).toBe(false);

        const badDir = createFixtureProject({
            'apps/desktop/src/views/DemoView/BadRadius.vue': [
                '<template>',
                '    <div class="rounded-lg">',
                '        <span class="h-6 w-6 rounded-control" />',
                '        <span class="rounded-full px-3 py-1">Legacy pill</span>',
                '    </div>',
                '</template>',
                '',
            ].join('\n'),
        });

        const badResult = runCli(['check', '--root', badDir, '--json']);
        expect(badResult.status).toBe(2);
        const badPayload = JSON.parse(badResult.stdout);
        const radiusErrors = badPayload.errors.filter(
            (e: { ruleId: string }) => e.ruleId === 'DS-RADIUS-SCALE'
        );
        expect(radiusErrors).toHaveLength(3);
    });

    it('user running design check on the TouchAI repository passes against the locked Phase 0 baseline', () => {
        const result = runCli(['check', '--json']);
        expect(result.status).toBe(0);
        const payload = JSON.parse(result.stdout);
        expect(payload.status).toBe('clear');
    }, 30_000);
});
