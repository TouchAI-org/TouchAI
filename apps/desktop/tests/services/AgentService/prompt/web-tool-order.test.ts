import { createWebFetchToolsFixture } from '@tests/utils/webFetchTools';
import { describe, expect, it } from 'vitest';

import { TOUCHAI_BUILTIN_SYSTEM_PROMPT } from '@/app/workflows/agent/instructions';

describe('user gets real web search instead of scraped search pages', () => {
    it('user given source references when the model answers then gets titled Markdown links', () => {
        expect(TOUCHAI_BUILTIN_SYSTEM_PROMPT).toContain('[descriptive title](URL)');
        expect(TOUCHAI_BUILTIN_SYSTEM_PROMPT).toContain('not as cards or compact chips');
    });

    it('user sees the model told to call web search for discovery instead of fetching result pages', () => {
        expect(TOUCHAI_BUILTIN_SYSTEM_PROMPT).toContain('builtin__web_search');
        expect(TOUCHAI_BUILTIN_SYSTEM_PROMPT).toContain('builtin__web_fetch');
        expect(TOUCHAI_BUILTIN_SYSTEM_PROMPT).toContain(
            'Do not fetch search result pages to imitate search'
        );
        expect(TOUCHAI_BUILTIN_SYSTEM_PROMPT).toContain(
            'Choose `builtin__web_search.provider` deliberately'
        );
        expect(TOUCHAI_BUILTIN_SYSTEM_PROMPT).toContain('`anysearch` for general search');
        expect(TOUCHAI_BUILTIN_SYSTEM_PROMPT).toContain('`auto` to follow settings');
    });

    it('user sees page reading described as reading known URLs, not discovery', () => {
        const { tool: webFetchTool } = createWebFetchToolsFixture();
        expect(webFetchTool.description).toContain('known public web pages');
        expect(webFetchTool.description).toContain('builtin__web_search for discovery');
        expect(JSON.stringify(webFetchTool.inputSchema)).toContain(
            'For discovery, call builtin__web_search'
        );
    });
});
