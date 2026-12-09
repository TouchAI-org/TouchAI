import { PREVIEW_SKILLS } from '../tests/visual/fixtures/search-view/previewDeps';

export type { SelectedSkill, SkillMetadata, SkillRootScope } from '../src/modules/skills/public';
export {
    deleteUserSkillDirectory,
    discoverManageableSkills,
    openUserSkillDirectory,
    readSkillContent,
    setUserSkillDisabled,
} from '../src/modules/skills/public';

// Match the search session's catalog without requiring native filesystem access.
export async function discoverSkills() {
    return PREVIEW_SKILLS;
}
