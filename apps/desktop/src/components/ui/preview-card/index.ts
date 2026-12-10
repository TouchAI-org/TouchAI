import { cva } from 'class-variance-authority';

export const previewCardVariants = cva('', {
    variants: {
        variant: {
            scroll: 'hairline rounded-card bg-background-primary p-3 shadow-popover',
            reference: 'rounded-panel bg-surface-floating p-3 shadow-hover-preview',
            'reference-compact':
                'hairline rounded-control bg-surface-floating px-2.5 py-2 shadow-preview-compact',
        },
    },
    defaultVariants: { variant: 'scroll' },
});

export const previewTextVariants = cva('', {
    variants: {
        variant: {
            title: 'text-compact font-medium text-text-primary',
            description: 'text-caption leading-5 text-text-secondary',
            note: 'text-caption leading-5 text-text-tertiary',
        },
    },
    defaultVariants: { variant: 'description' },
});
