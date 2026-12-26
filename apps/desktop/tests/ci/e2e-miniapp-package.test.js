import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { writeMiniappPackage } from '../../e2e-tests/test/support/miniapp-package.js';

describe.skipIf(process.platform !== 'win32')(
    'given a complete Windows application fixture',
    () => {
        let directory;
        let entries;
        beforeAll(() => {
            directory = fs.mkdtempSync(path.join(os.tmpdir(), 'miniapp-package-test-'));
            const filename = path.join(directory, 'application.miniapp');
            writeMiniappPackage(
                filename,
                { name: 'Example' },
                {
                    'index.html': '<main>App</main>',
                    'assets/message.txt': '\u4e2d\u6587',
                }
            );
            entries = JSON.parse(
                execFileSync(
                    'powershell.exe',
                    [
                        '-NoProfile',
                        '-NonInteractive',
                        '-Command',
                        '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.IO.Compression.FileSystem; $zip=[IO.Compression.ZipFile]::OpenRead($env:TOUCHAI_PACKAGE_TARGET); try { $entries=@($zip.Entries | ForEach-Object { $reader=[IO.StreamReader]::new($_.Open()); try { @{name=$_.FullName;content=$reader.ReadToEnd()} } finally { $reader.Dispose() } }); ConvertTo-Json -InputObject $entries -Compress } finally { $zip.Dispose() }',
                    ],
                    {
                        windowsHide: true,
                        encoding: 'utf8',
                        env: { ...process.env, TOUCHAI_PACKAGE_TARGET: filename },
                    }
                )
            );
        }, 60_000);
        afterAll(() => {
            if (directory) fs.rmSync(directory, { recursive: true, force: true });
        });
        it('user when packaging nested assets then receives one portable archive with unchanged source bytes', () => {
            expect(
                fs.readdirSync(directory).filter((name) => name.startsWith('application'))
            ).toEqual(['application.miniapp']);
            expect(entries.sort((a, b) => a.name.localeCompare(b.name))).toEqual([
                { name: 'app/assets/message.txt', content: '\u4e2d\u6587' },
                { name: 'app/index.html', content: '<main>App</main>' },
                { name: 'manifest.json', content: '{"name":"Example"}' },
            ]);
        });
    }
);
