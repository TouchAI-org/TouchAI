import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Build a distribution artifact outside the app; installation still uses the native picker. */
export function writeMiniappPackage(filename, manifest, files) {
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    const source = fs.mkdtempSync(path.join(path.dirname(filename), 'package-source-'));
    fs.mkdirSync(path.join(source, 'app'), { recursive: true });
    fs.writeFileSync(path.join(source, 'manifest.json'), JSON.stringify(manifest));
    for (const [name, content] of Object.entries(files)) {
        const target = path.join(source, 'app', name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
    }
    execFileSync(
        'powershell.exe',
        [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$source = [IO.Path]::GetFullPath($env:TOUCHAI_PACKAGE_SOURCE)
$archive = [IO.Compression.ZipFile]::Open($env:TOUCHAI_PACKAGE_TARGET, [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($file in [IO.Directory]::EnumerateFiles($source, '*', [IO.SearchOption]::AllDirectories)) {
        $name = $file.Substring($source.Length + 1).Replace([char]92, [char]47)
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file, $name) | Out-Null
    }
} finally { $archive.Dispose() }`,
        ],
        {
            windowsHide: true,
            env: {
                ...process.env,
                TOUCHAI_PACKAGE_SOURCE: source,
                TOUCHAI_PACKAGE_TARGET: filename,
            },
        }
    );
    return filename;
}

export function packMiniappFixture(directory, filename) {
    const files = {};
    function visit(current, prefix = '') {
        for (const item of fs.readdirSync(current, { withFileTypes: true })) {
            const name = prefix + item.name;
            if (item.isDirectory()) visit(path.join(current, item.name), `${name}/`);
            else files[name] = fs.readFileSync(path.join(current, item.name));
        }
    }
    visit(path.join(directory, 'app'));
    return writeMiniappPackage(
        filename,
        JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8')),
        files
    );
}
