import { expect, it } from 'vitest';

import { assembleMiniappAuthoring } from '@/app/composition/miniapps';
const executeMiniappAuthoring = assembleMiniappAuthoring();
import { visualReplyLibrary } from '@/components/visualReply/library';
import { visualReplySystemPrompt } from '@/prompts/visualReply';
import { estimateTokens } from '@/utils/promptBreakdown';

it('user given visual replies when starting a conversation then retains context capacity and can request the supported component signatures', async () => {
    expect(estimateTokens(visualReplySystemPrompt)).toBeLessThanOrEqual(128);
    expect(visualReplySystemPrompt).toContain('builtin__miniapp');
    const guide = (await executeMiniappAuthoring({ operation: 'guide' })) as {
        visualReplies: string;
    };
    expect(typeof guide.visualReplies).toBe('string');
    expect(estimateTokens(guide.visualReplies)).toBeLessThanOrEqual(2048);
    for (const component of Object.values(visualReplyLibrary.toSpec().components))
        expect(guide.visualReplies).toContain(component.signature);
    expect(guide.visualReplies).toContain('openui-lang');
    expect(guide.visualReplies).toContain('touchai-artifact');
});
