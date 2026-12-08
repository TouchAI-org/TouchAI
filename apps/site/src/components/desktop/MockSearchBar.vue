<!--
  SITE ADAPTATION of apps/desktop/src/views/SearchView/components/SearchBar/index.vue (TouchAI pr-920, e62eb2b9).
  The template below is the SearchBar's own markup with its classes unchanged. Tiptap cannot run in a static
  page, so the editor is drawn as the DOM Tiptap renders (.tiptap > p) and the real tag NodeViews
  (AttachmentTagView, SkillTagView) are mounted with static node props. Styles come from SearchBar/style.css.
  Site additions: the blinking caret stand-in (.kb-caret) and [data-kb-*] hooks the scroll script toggles.
-->
<template>
    <div
        data-testid="search-bar"
        :data-conversation="conversation || undefined"
        class="search-bar-container relative flex min-h-15 w-full shrink-0 gap-2.5 py-2 pr-3 pl-3.5 items-center"
        :class="[conversation ? 'border-t border-hairline bg-conversation-composer' : '']"
    >
        <div class="logo-container flex shrink-0">
            <LogoButton plain :aria-label="t('settings.general.searchActions.modelToggle')" tabindex="-1">
                <img :src="searchLogo" alt="TouchAI" class="size-8 rounded-full select-none" />
            </LogoButton>
        </div>

        <div
            data-testid="search-editor-host"
            class="search-bar-editor-host flex min-h-8 min-w-0 flex-1 cursor-text self-stretch overflow-y-auto items-center"
        >
            <div class="search-bar-editor-content w-full min-w-0 flex-1">
                <div class="tiptap ProseMirror" translate="no">
                    <p
                        :class="{ 'is-editor-empty': empty }"
                        :data-placeholder="placeholder"
                        data-kb-editor
                    ><AttachmentTagView
                            v-if="file"
                            data-kb-file-tag
                            :node="fileNode"
                            :delete-node="noop"
                            :decorations="[]"
                        /><SkillTagView
                            v-if="skill"
                            data-kb-skill-tag
                            :node="skillNode"
                            :decorations="[]"
                        /><span data-kb-typed></span><span class="kb-caret" aria-hidden="true"></span></p>
                </div>
            </div>
        </div>
    </div>
    <slot name="results" />
</template>

<script setup lang="ts">
    import searchLogoAsset from '@/assets/logo.svg';
    import { LogoButton } from '@/components/ui/button';
    import { t } from '@/i18n';
    import AttachmentTagView from '@/views/SearchView/components/SearchBar/tags/attachment/AttachmentTagView.vue';
    import SkillTagView from '@/views/SearchView/components/SearchBar/tags/skill/SkillTagView.vue';

    const props = withDefaults(
        defineProps<{
            conversation?: boolean;
            empty?: boolean;
            file?: { name: string; path: string };
            skill?: { name: string; path: string };
        }>(),
        { conversation: false, empty: true, file: undefined, skill: undefined }
    );
    const placeholder = t(props.conversation ? 'search.conversationPlaceholder' : 'search.placeholder');
    // Astro imports an SVG as image metadata; Vite in the app gives the URL string.
    const logo = searchLogoAsset as unknown as string | { src: string };
    const searchLogo = typeof logo === 'string' ? logo : logo.src;
    const noop = () => {};
    const fileNode = props.file
        ? ({
              attrs: {
                  attachmentId: 'kb-file',
                  fileType: 'file',
                  fileName: props.file.name,
                  path: props.file.path,
                  supportStatus: 'supported',
              },
          } as never)
        : (undefined as never);
    const skillNode = props.skill
        ? ({ attrs: { name: props.skill.name, path: props.skill.path } } as never)
        : (undefined as never);
</script>
