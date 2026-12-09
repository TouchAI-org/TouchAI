// Adapted from https://www.fluidfunctionalism.com/r/shape-context.json
// Single rounded mode only — pill mode and global R shortcut removed.

export interface ShapeClasses {
    item: string;
    bg: string;
    focusRing: string;
    mergedBg: string;
    container: string;
    button: string;
    input: string;
}

export const shape: ShapeClasses = {
    item: 'rounded-control',
    bg: 'rounded-control',
    focusRing: 'rounded-control',
    mergedBg: 'rounded-control',
    container: 'rounded-panel',
    button: 'rounded-control',
    input: 'rounded-full',
};
