// The guest bundle only needs Button's retry label. Keeping this boundary local avoids
// importing the desktop message catalog into every compiled Miniapp UI package.
export function t(key: string): string {
    return key === 'common.retry' ? 'Retry' : key;
}
