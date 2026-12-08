// STUB for the website (not from pr-920): type-only stand-in for a desktop module the vendored UI imports types from.
// SkillPickerState is copied from apps/desktop/src/views/SearchView/components/SearchBar/composables/useSkillAutocomplete.ts.
import type { SkillMetadata } from '@/app/api/skills/catalog';

export interface SkillPickerState {
    listId: string;
    query: string;
    loading: boolean;
    error: boolean;
    candidates: SkillMetadata[];
    highlightedIndex: number;
}
