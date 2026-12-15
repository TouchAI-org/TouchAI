import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { captureV2ex, locateV2ex } from '../src/v2ex.js';

describe('user saves a V2EX topic or one reply', () => {
    it('user gets the topic identity from the topic id, not the page title', () => {
        const located = locateV2ex('https://www.v2ex.com/t/1234?p=2');

        assert.deepEqual(located, { topicId: '1234' });
    });

    it('user gets the reply anchor from r_58 and not from the displayed floor 4', () => {
        const capture = captureV2ex(
            {
                url: 'https://www.v2ex.com/t/1234',
                title: '引用一条回复，到底该记楼号还是链接？',
                body: '主楼正文',
                replyId: '58',
                replyBody: '显示在右侧的楼号，不一定就是回复的身份。',
                replyAuthor: '折页',
                selectionText: '显示在右侧的楼号，不一定就是回复的身份。',
            },
            '显示在右侧的楼号，不一定就是回复的身份。',
            { intent: 'selection' }
        );

        assert.equal(capture.target_key, 'reply:58/whole');
        assert.equal(capture.open_url, 'https://www.v2ex.com/t/1234#r_58');
        assert.equal(capture.selector_kind, 'quote');
        assert.equal(capture.coverage, 'excerpt');
        assert.equal(capture.author, '折页');
    });

    it('user using the passage entry with no marked passage still saves no reply', () => {
        assert.throws(
            () =>
                captureV2ex(
                    {
                        url: 'https://www.v2ex.com/t/1234',
                        title: '主题',
                        body: '主楼正文',
                        replyId: '58',
                        replyBody: '这一楼的完整回复。',
                        replyAuthor: '折页',
                    },
                    '',
                    { intent: 'selection' }
                ),
            /unsupported-selection/u,
            'the right-click entry owns whole replies, so passage mode still refuses a bare id'
        );
    });

    it('user saving from the toolbar keeps the topic even when a reply id leaks in', () => {
        const capture = captureV2ex(
            {
                url: 'https://www.v2ex.com/t/1234#r_58',
                title: '主题',
                body: '主楼正文',
                replyId: '58',
                replyBody: '这一楼的完整回复。',
                replyAuthor: '折页',
            },
            '',
            { intent: 'parent' }
        );

        assert.deepEqual(
            {
                target_key: capture.target_key,
                body: capture.body,
                author: capture.author,
                open_url: capture.open_url,
            },
            {
                target_key: 'topic/whole',
                body: '主楼正文',
                author: null,
                open_url: 'https://www.v2ex.com/t/1234',
            }
        );
    });

    it('user gets a topic excerpt, not a made-up reply, when the reply id is missing', () => {
        const capture = captureV2ex(
            {
                url: 'https://www.v2ex.com/t/1234',
                title: '主题',
                body: '主楼正文：没有回复 ID 的选段。',
                topicText: '主楼正文：没有回复 ID 的选段。',
                selectionText: '没有回复 ID 的选段。',
            },
            '没有回复 ID 的选段。',
            { intent: 'selection' }
        );

        assert.match(capture.target_key, /^excerpt:[0-9a-f]{8}\/whole$/u);
        assert.equal(capture.open_url, 'https://www.v2ex.com/t/1234');
        assert.equal(capture.open_precision, 'parent');
    });

    it('user saving from the toolbar ignores a reply id the address only hinted at', () => {
        const capture = captureV2ex(
            {
                url: 'https://www.v2ex.com/t/1234#r_58',
                title: '主题',
                body: '主楼正文',
                addressReplyId: '58',
            },
            '',
            { intent: 'parent' }
        );

        assert.equal(capture.target_key, 'topic/whole');
        assert.equal(capture.open_url, 'https://www.v2ex.com/t/1234');
    });

    it('user is refused a stale menu text the page no longer shows', () => {
        assert.throws(
            () =>
                captureV2ex(
                    { url: 'https://www.v2ex.com/t/1234', title: '主题', body: '主楼正文' },
                    '这段选区已经不在了。',
                    { intent: 'selection' }
                ),
            /unsupported-selection/u
        );
    });

    it('user is refused outside a topic page', () => {
        assert.equal(locateV2ex('https://www.v2ex.com/member/someone'), null);
        assert.throws(
            () => captureV2ex({ url: 'https://www.v2ex.com/', title: '首页', body: 'x' }),
            /unsupported-page/u
        );
    });
});
