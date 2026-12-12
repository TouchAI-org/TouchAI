import { PREVIEW_SKILLS } from '../tests/visual/fixtures/search-view/previewDeps';

export type { SelectedSkill, SkillMetadata, SkillRootScope } from '../src/modules/skills/public';

/**
 * Storybook-only catalog stub.
 *
 * A story must not need a Rust filesystem backend, so the manageable catalog mirrors
 * the search session's preview skills instead of reading the real skill roots.
 */
const PREVIEW_MANAGEABLE = PREVIEW_SKILLS.map((skill) => ({
    name: skill.name,
    description: skill.description,
    shortDescription: skill.shortDescription ?? null,
    path: skill.path,
    directory: skill.directory,
    disabled: false,
    builtIn: skill.builtIn ?? false,
    scope: skill.scope ?? ('shared' as const),
}));

export async function discoverSkills() {
    return PREVIEW_SKILLS;
}

export async function discoverManageableSkills() {
    return PREVIEW_MANAGEABLE;
}

export async function readSkillContent(skill: { name: string; path: string }) {
    return `# ${skill.name}\n\nThis skill is rendered from the Storybook catalog stub.`;
}

export async function setUserSkillDisabled() {}

export async function deleteUserSkillDirectory() {}

export async function openUserSkillDirectory() {}
