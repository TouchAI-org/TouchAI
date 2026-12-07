import { createFileTreeIconResolver, getBuiltInSpriteSheet } from '@pierre/trees';

const resolver = createFileTreeIconResolver({
    set: 'complete',
    byFileName: {
        'package.json': 'file-tree-builtin-npm',
        'package-lock.json': 'file-tree-builtin-npm',
        'tsconfig.json': 'file-tree-builtin-typescript',
    },
    byFileExtension: {
        heic: 'file-tree-builtin-image',
        heif: 'file-tree-builtin-image',
        ipynb: 'file-tree-builtin-python',
        ps1: 'file-tree-builtin-bash',
        bat: 'file-tree-builtin-bash',
        cmd: 'file-tree-builtin-bash',
    },
});
const fallback = { name: 'file-tree-builtin-default', token: 'default' };
const spriteId = 'touchai-pierre-file-icons';

export function resolvePierreFileIcon(name: string): { name: string; token: string } {
    const basename = name.trim().replace(/\\/g, '/').split('/').pop() ?? '';
    const icon = resolver.resolveIcon('file-tree-icon-file', basename);
    // Pierre 1.1.1 reads its built-in maps as plain objects. A name such as
    // `constructor` must remain an unknown file, not resolve to Object.prototype.
    const token = icon.token ?? icon.name.slice('file-tree-builtin-'.length);
    return typeof token === 'string' ? { name: icon.name, token } : fallback;
}

export function ensurePierreFileIconSprite(): void {
    if (document.getElementById(spriteId)) return;
    const container = document.createElement('div');
    container.id = spriteId;
    container.setAttribute('aria-hidden', 'true');
    Object.assign(container.style, {
        position: 'absolute',
        width: '0',
        height: '0',
        overflow: 'hidden',
        pointerEvents: 'none',
    });
    // Only the pinned library's static SVG enters the DOM, never a file's contents.
    // Keep one bounded sprite per document, shared by every attachment and link.
    container.innerHTML = getBuiltInSpriteSheet('complete');
    document.body.append(container);
}
