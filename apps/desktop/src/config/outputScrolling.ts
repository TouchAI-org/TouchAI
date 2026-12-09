export const OUTPUT_SCROLL_BEHAVIORS = [
    'auto',
    'follow_output',
    'stay_position',
    'jump_to_top',
] as const;

export type OutputScrollBehavior = (typeof OUTPUT_SCROLL_BEHAVIORS)[number];
