import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const SHA256_HEX_LENGTH = 64;
const TOOLS_RESOURCE_DIR = 'tools';

export function parseManifest(text) {
    const manifest = JSON.parse(text);

    if (typeof manifest?.target !== 'string' || !manifest.target) {
        throw new Error('bundled tools manifest has no target');
    }
    if (!Array.isArray(manifest.files)) {
        throw new Error('bundled tools manifest has no files array');
    }

    const seen = new Set();
    const files = manifest.files.map((entry) => {
        const relativePath = entry?.path;
        const digest = entry?.sha256;

        if (typeof relativePath !== 'string' || !isSafeRelativePath(relativePath)) {
            throw new Error(
                `bundled tools manifest declares unsafe path ${JSON.stringify(relativePath)}`
            );
        }
        if (
            typeof digest !== 'string' ||
            digest.length !== SHA256_HEX_LENGTH ||
            !/^[0-9a-f]+$/i.test(digest)
        ) {
            throw new Error(`bundled tools manifest entry ${relativePath} has no SHA256 digest`);
        }
        if (seen.has(relativePath)) {
            throw new Error(`bundled tools manifest declares ${relativePath} twice`);
        }
        seen.add(relativePath);

        return { path: relativePath, sha256: digest.toLowerCase() };
    });

    return { target: manifest.target, files };
}

export function isSafeRelativePath(relativePath) {
    if (!relativePath || path.isAbsolute(relativePath) || /^[\\/]/.test(relativePath)) {
        return false;
    }

    return relativePath
        .split(/[\\/]/)
        .every((segment) => segment && segment !== '.' && segment !== '..');
}

export function sha256File(filePath) {
    return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function listFiles(root, base = root) {
    const found = [];

    for (const entry of readdirSync(root, { withFileTypes: true })) {
        const absolute = path.join(root, entry.name);
        if (entry.isDirectory()) {
            found.push(...listFiles(absolute, base));
            continue;
        }
        found.push(path.relative(base, absolute).split(path.sep).join('/'));
    }

    return found.sort();
}

// A staged file that no longer matches the build is a broken package, not a
// warning: the digest compiled into the binary is what the runtime enforces.
export function verifyFiles({ root, files, label }) {
    const problems = [];

    for (const { path: relativePath, sha256 } of files) {
        const filePath = path.join(root, relativePath);
        let metadata;

        try {
            metadata = lstatSync(filePath, { throwIfNoEntry: false });
        } catch (error) {
            problems.push(`${label}: ${relativePath} cannot be inspected (${error.message})`);
            continue;
        }
        if (!metadata) {
            problems.push(`${label}: ${relativePath} is missing`);
            continue;
        }
        if (!metadata.isFile()) {
            problems.push(`${label}: ${relativePath} is not a regular file`);
            continue;
        }

        const found = sha256File(filePath);
        if (found !== sha256) {
            problems.push(`${label}: ${relativePath} has digest ${found}, expected ${sha256}`);
        }
    }

    return problems;
}

export function undeclaredFiles({ stageDir, files }) {
    const declared = new Set(files.map((file) => file.path));

    return listFiles(stageDir).filter((relativePath) => !declared.has(relativePath));
}

export function copyDeclaredFiles({ stageDir, destination, files }) {
    if (existsSync(destination) && readdirSync(destination).length > 0) {
        throw new Error(`copy destination ${destination} is not empty`);
    }
    mkdirSync(destination, { recursive: true });

    return files.map(({ path: relativePath }) => {
        const source = path.join(stageDir, relativePath);
        const target = path.join(destination, relativePath);

        mkdirSync(path.dirname(target), { recursive: true });
        copyFileSync(source, target);

        return relativePath;
    });
}

function parseArgs(argv) {
    const options = {};

    for (let index = 0; index < argv.length; index += 1) {
        const key = argv[index];
        if (!key.startsWith('--')) {
            throw new Error(`unknown argument ${key}`);
        }
        options[key.slice(2)] = argv[index + 1];
        index += 1;
    }

    if (!options.manifest) {
        throw new Error(
            'usage: verify-bundled-tools.mjs --manifest <file> [--stage <dir> [--copy-to <dir>]] [--resources-root <dir>]'
        );
    }

    return options;
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const manifest = parseManifest(readFileSync(options.manifest, 'utf8'));
    const problems = [];

    if (options.stage) {
        problems.push(
            ...verifyFiles({ root: options.stage, files: manifest.files, label: 'stage' })
        );
        problems.push(
            ...undeclaredFiles({ stageDir: options.stage, files: manifest.files }).map(
                (relativePath) => `stage: ${relativePath} is not declared by the manifest`
            )
        );
    }
    if (options['resources-root']) {
        problems.push(
            ...verifyFiles({
                root: path.join(options['resources-root'], TOOLS_RESOURCE_DIR),
                files: manifest.files,
                label: 'bundle',
            })
        );
    }

    if (problems.length > 0) {
        for (const problem of problems) {
            console.error(problem);
        }
        process.exit(1);
    }

    if (options['copy-to']) {
        if (!options.stage) {
            console.error('--copy-to needs --stage');
            process.exit(1);
        }
        const copied = copyDeclaredFiles({
            stageDir: options.stage,
            destination: options['copy-to'],
            files: manifest.files,
        });
        problems.push(
            ...verifyFiles({
                root: options['copy-to'],
                files: manifest.files,
                label: 'copied',
            })
        );
        if (problems.length > 0) {
            for (const problem of problems) {
                console.error(problem);
            }
            process.exit(1);
        }
        console.log(`copied ${copied.length} packaged tools to ${options['copy-to']}`);
    }

    console.log(
        `verified ${manifest.files.length} tools for ${manifest.target}: ${manifest.files
            .map((file) => file.path)
            .join(', ')}`
    );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main();
}
