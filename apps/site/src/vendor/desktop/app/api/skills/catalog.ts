// STUB for the website (not from pr-920): type-only stand-in for a desktop module the vendored UI imports types from.
// Field names follow apps/desktop/src/modules/skills/contracts.ts.
export type SkillRootScope = 'app' | 'global';
export interface SkillMetadata {
    name: string;
    path: string;
    description: string;
    shortDescription?: string;
    scope: SkillRootScope;
    builtIn?: boolean;
    [key: string]: unknown;
}
export interface SelectedSkill {
    name: string;
    path: string;
}
