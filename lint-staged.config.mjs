import path from 'node:path';

const commandExtension = process.platform === 'win32' ? '.cmd' : '';

function localBinary(name, packageRoot = '.') {
    const binaryPath = path.join(packageRoot, 'node_modules', '.bin', name + commandExtension);

    return process.platform === 'win32' ? binaryPath : './' + binaryPath;
}

const rootEslint = localBinary('eslint');
const desktopEslint = localBinary('eslint', path.join('apps', 'desktop'));
const prettier = localBinary('prettier') + ' --write --ignore-path .prettierignore';

export default {
    'apps/desktop/**/*.{js,ts,vue}': [
        desktopEslint + ' --fix',
        prettier,
    ],
    'apps/site/**/*.{astro,css,js,md,mdx,ts}': [prettier],
    '*.{json,md,html,css,yml,yaml}': [prettier],
    'apps/desktop/src-tauri/**/*.rs': ['cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml --'],
    '{packages,tooling}/**/*.{js,mjs,ts}': [
        rootEslint + ' --fix',
        prettier,
    ],
};
