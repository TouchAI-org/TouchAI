// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { auditI18nCopy, runLayerBStaticAudit } from './static.mjs';
import { syncDesignTokens } from './sync.mjs';
import { runLayerAChecks } from './tokens.mjs';

const DEFAULT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const MANIFEST_REL = 'tooling/design/manifest.json';
const BASELINE_REL = 'tooling/design/debt-baseline.json';
const SUPPRESSIONS_REL = 'apps/desktop/eslint-suppressions.json';

function parseArgs(argv) {
    const command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'check';
    const flags = {
        root: DEFAULT_ROOT,
        json: false,
        changed: false,
        check: false,
        writeBaseline: false,
    };
    for (let i = command === argv[0] ? 1 : 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--json') flags.json = true;
        else if (arg === '--changed') flags.changed = true;
        else if (arg === '--check') flags.check = true;
        else if (arg === '--write-baseline') flags.writeBaseline = true;
        else if (arg === '--root' && argv[i + 1]) {
            flags.root = path.resolve(argv[i + 1]);
            i += 1;
        }
    }
    return { command, flags };
}

function readJson(filePath, fallback) {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function getChangedFiles(projectRoot) {
    const res = spawnSync('git', ['diff', '--name-only', '--diff-filter=ACMR', 'HEAD'], {
        cwd: projectRoot,
        encoding: 'utf8',
        windowsHide: true,
    });
    const untracked = spawnSync('git', ['ls-files', '--others', '--exclude-standard'], {
        cwd: projectRoot,
        encoding: 'utf8',
        windowsHide: true,
    });
    if (res.status !== 0) return null;
    const files = [...(res.stdout ?? '').split('\n'), ...(untracked.stdout ?? '').split('\n')]
        .map((f) => f.trim())
        .filter(Boolean);
    return files;
}

function evaluateRatchet(
    layerAFindings,
    rawLayerBFindings,
    scopedRawValues,
    scopedStyles,
    baseline
) {
    const errors = [];
    const warnings = [];
    const grandfathered = [];

    for (const f of layerAFindings) {
        if (f.severity === 'error') errors.push(f);
        else if (f.severity === 'warn') warnings.push(f);
        else grandfathered.push(f);
    }

    const baseCounts = baseline?.layerB?.counts ?? {};
    const grouped = new Map();
    for (const f of rawLayerBFindings) {
        const bucketKey = `${f.ruleId}::${f.file}`;
        if (!grouped.has(bucketKey)) grouped.set(bucketKey, []);
        grouped.get(bucketKey).push(f);
    }

    for (const [bucketKey, list] of grouped) {
        const allowed = Number(baseCounts[bucketKey] ?? 0);
        // Existing grandfathered count stays tolerated; any additional violation in that file/rule is an immediate error.
        for (let i = 0; i < list.length; i += 1) {
            const item = { layer: 'B', ...list[i] };
            if (i < allowed) {
                grandfathered.push({ ...item, severity: 'grandfathered' });
            } else {
                errors.push({ ...item, severity: 'error' });
            }
        }
    }

    /*
     * The ratchet counts design values written as literals inside a <style> block, because
     * that is what actually bypasses the token layer. The line count is reported next to it
     * only to order the migration work, so a file that legitimately needs structural CSS
     * (pseudo elements, `:deep`, media queries, keyframes) is not treated as debt for being
     * long.
     */
    const baseScoped = baseline?.layerB?.scopedRawValues ?? {};
    for (const [file, rawValues] of Object.entries(scopedRawValues)) {
        const allowedRawValues = Number(baseScoped[file] ?? 0);
        if (rawValues > allowedRawValues) {
            errors.push({
                layer: 'B',
                ruleId: 'DS-SCOPED-RAW-VALUE-RATCHET',
                severity: 'error',
                file,
                line: 1,
                reason:
                    allowedRawValues === 0
                        ? `New hard-coded design values in <style> (${rawValues} literal values)`
                        : `<style> literals grew from ${allowedRawValues} to ${rawValues}`,
                fix: 'Read the value from a token, or move the formula into a named @utility in apps/desktop/src/styles/utilities/',
            });
        } else {
            grandfathered.push({
                layer: 'B',
                ruleId: 'DS-SCOPED-RAW-VALUE-RATCHET',
                severity: 'grandfathered',
                file,
                line: 1,
                reason: `Grandfathered <style> literals (${rawValues}/${allowedRawValues} values)`,
                fix: 'Drain local style literals into tokens, utilities or primitives',
            });
        }
    }

    return { errors, warnings, grandfathered };
}

function buildBaselineObject(layerA, rawLayerBFindings, scopedRawValues, scopedStyles) {
    const counts = {};
    for (const f of rawLayerBFindings) {
        const key = `${f.ruleId}::${f.file}`;
        counts[key] = (counts[key] ?? 0) + 1;
    }
    const sortedCounts = Object.fromEntries(
        Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))
    );
    const sortedScoped = Object.fromEntries(
        Object.entries(scopedStyles).sort(([a], [b]) => a.localeCompare(b))
    );
    const sortedRawValues = Object.fromEntries(
        Object.entries(scopedRawValues).sort(([a], [b]) => a.localeCompare(b))
    );

    return {
        version: 1,
        layerA: {
            weakContrastPairs: layerA.weakContrastReport.map((item) => item.pair).sort(),
            legacyShadows: layerA.legacyShadowsReport.map((item) => item.token).sort(),
        },
        layerB: {
            counts: sortedCounts,
            // Ratcheted debt: literal design values hidden inside a <style> block.
            scopedRawValues: sortedRawValues,
            // Informational: migration order, not debt. Structural CSS stays legitimate.
            scopedStyles: sortedScoped,
        },
    };
}

function countEslintSuppressions(projectRoot) {
    const file = path.join(projectRoot, SUPPRESSIONS_REL);
    if (!fs.existsSync(file)) return { files: 0, entries: 0 };
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const files = Object.keys(data).length;
    let entries = 0;
    for (const rules of Object.values(data)) {
        for (const info of Object.values(rules ?? {})) {
            entries += Number(info?.count ?? 0);
        }
    }
    return { files, entries };
}

function formatFinding(f) {
    return `[${f.ruleId}] ${f.file}:${f.line} | ${f.reason} | ${f.fix}`;
}

function runCheck(projectRoot, flags) {
    const manifest = readJson(path.join(projectRoot, MANIFEST_REL), {});
    const baseline = readJson(path.join(projectRoot, BASELINE_REL), {
        version: 1,
        layerA: { weakContrastPairs: [], legacyShadows: [] },
        layerB: { counts: {}, scopedRawValues: {}, scopedStyles: {} },
    });

    const changedFiles = flags.changed ? getChangedFiles(projectRoot) : null;
    const layerA = runLayerAChecks(projectRoot, baseline);
    const layerB = runLayerBStaticAudit(projectRoot, manifest, { changedFiles });
    const { errors, warnings, grandfathered } = evaluateRatchet(
        layerA.findings,
        layerB.rawFindings,
        layerB.scopedRawValues,
        layerB.scopedStyles,
        baseline
    );

    const status = errors.length === 0 ? 'clear' : 'blocked';
    const payload = {
        status,
        errorCount: errors.length,
        warningCount: warnings.length,
        grandfatheredCount: grandfathered.length,
        errors,
        warnings,
    };

    if (flags.json) {
        process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    } else if (errors.length === 0) {
        process.stdout.write(
            `design:check CLEAR (0 errors, ${warnings.length} warnings, ${grandfathered.length} grandfathered)\n`
        );
    } else {
        for (const err of errors) {
            process.stderr.write(`${formatFinding(err)}\n`);
        }
        process.stderr.write(
            `\ndesign:check BLOCKED (${errors.length} errors, ${grandfathered.length} grandfathered)\n`
        );
    }

    return errors.length === 0 ? 0 : 2;
}

function runDoctor(projectRoot, flags) {
    const manifest = readJson(path.join(projectRoot, MANIFEST_REL), {});
    const emptyBaseline = {
        version: 1,
        layerA: { weakContrastPairs: [], legacyShadows: [] },
        layerB: { counts: {}, scopedRawValues: {}, scopedStyles: {} },
    };

    const layerA = runLayerAChecks(projectRoot, emptyBaseline);
    const layerB = runLayerBStaticAudit(projectRoot, manifest);
    const nextBaseline = buildBaselineObject(
        layerA,
        layerB.rawFindings,
        layerB.scopedRawValues,
        layerB.scopedStyles
    );
    const suppressions = countEslintSuppressions(projectRoot);
    const i18nCopyAudit = auditI18nCopy(projectRoot);

    if (flags.writeBaseline) {
        const target = path.join(projectRoot, BASELINE_REL);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, `${JSON.stringify(nextBaseline, null, 4)}\n`, 'utf8');
    }

    const ruleTotals = {};
    for (const f of layerB.rawFindings) {
        ruleTotals[f.ruleId] = (ruleTotals[f.ruleId] ?? 0) + 1;
    }

    const report = {
        eslintSuppressions: suppressions,
        weakContrastTop10: layerA.weakContrastReport.slice(0, 10),
        legacyShadows: layerA.legacyShadowsReport,
        scopedStyleFiles: Object.keys(layerB.scopedStyles).length,
        scopedStyleLines: Object.values(layerB.scopedStyles).reduce((a, b) => a + b, 0),
        scopedRawValues: Object.values(layerB.scopedRawValues).reduce((a, b) => a + b, 0),
        layerBRuleTotals: ruleTotals,
        i18nCopyAudit,
        baselineWritten: flags.writeBaseline,
    };

    if (flags.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
        process.stdout.write('TouchAI Design System Doctor\n');
        process.stdout.write(
            `  ESLint suppressions : ${suppressions.entries} across ${suppressions.files} files\n`
        );
        process.stdout.write(
            `  Vue <style> debt    : ${report.scopedStyleLines} non-empty lines across ${report.scopedStyleFiles} files\n`
        );
        process.stdout.write(
            `  <style> raw values  : ${report.scopedRawValues} ratcheted literal design values\n`
        );
        process.stdout.write(
            `  Weak AA pairs       : ${layerA.weakContrastReport.length} (weakest: ${layerA.weakContrastReport[0] ? `${layerA.weakContrastReport[0].pair} ${layerA.weakContrastReport[0].ratio}:1` : 'none'})\n`
        );
        process.stdout.write(`  Legacy shadows      : ${layerA.legacyShadowsReport.length}\n`);
        process.stdout.write(`  i18n copy warnings  : ${i18nCopyAudit.length}\n`);
        for (const [rule, count] of Object.entries(ruleTotals).sort()) {
            process.stdout.write(`  ${rule.padEnd(26)}: ${count}\n`);
        }
        if (flags.writeBaseline) {
            process.stdout.write(`Updated baseline: ${BASELINE_REL}\n`);
        }
    }

    return 0;
}

function runSync(projectRoot, flags) {
    const result = syncDesignTokens(projectRoot, { checkOnly: flags.check });
    if (!result.synced) {
        process.stderr.write(
            `[DS-TOKEN-SYNC] ${result.file}:1 | generated token list does not match tokens/*.css | Run \`pnpm design:sync\`\n`
        );
        return 2;
    }
    if (!flags.json) {
        process.stdout.write(
            result.changed
                ? `design:sync UPDATED ${result.file}\n`
                : `design:sync UP-TO-DATE ${result.file}\n`
        );
    }
    return 0;
}

function runVerify(projectRoot, flags) {
    const checkStatus = runCheck(projectRoot, flags);
    if (checkStatus !== 0) return checkStatus;

    const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    const contractRun = spawnSync(
        pnpmCmd,
        [
            '--filter',
            '@touchai/desktop',
            'exec',
            'vitest',
            'run',
            '--configLoader',
            'runner',
            'tests/styles/design-token-values.test.ts',
            'tests/ci/design-widget-contract.test.ts',
        ],
        { cwd: projectRoot, stdio: 'inherit', shell: process.platform === 'win32' }
    );
    return contractRun.status === 0 ? 0 : 2;
}

const { command, flags } = parseArgs(process.argv.slice(2));
let exitCode;
if (command === 'check') exitCode = runCheck(flags.root, flags);
else if (command === 'doctor') exitCode = runDoctor(flags.root, flags);
else if (command === 'sync') exitCode = runSync(flags.root, flags);
else if (command === 'verify') exitCode = runVerify(flags.root, flags);
else {
    process.stderr.write(`Unknown design command: ${command}\n`);
    exitCode = 1;
}
process.exit(exitCode);
