import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

describe('given all desktop surfaces share one scrollbar skin', () => {
    it('user receives the shared scrollbar instead of a local skin or permanently hidden scrollbar', () => {
        const root = resolve('src');
        const exceptions = readdirSync(root, { recursive: true })
            .map(String)
            .filter((file) => /\.(css|vue|ts)$/.test(file))
            .filter((file) => !file.replaceAll('\\', '/').startsWith('components/ui/scroll-area/'))
            .filter((file) =>
                /::-(?:webkit|moz)-scrollbar|scrollbar-(?:width|color)\s*:|\bno-scrollbar\b/.test(
                    readFileSync(resolve(root, file), 'utf8')
                )
            );
        expect(exceptions).toEqual([]);
    });
});
