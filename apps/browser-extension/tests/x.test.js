import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { captureX, locateX } from '../src/x.js';

const statusUrl = 'https://x.com/zhiyu/status/42';

describe('user saves an X post, article or selected passage', () => {
    it('user gets the status identity from the card own permalink', () => {
        assert.deepEqual(locateX(statusUrl), {
            kind: 'status',
            id: '42',
            handle: 'zhiyu',
            openUrl: statusUrl,
        });

        const capture = captureX({
            url: statusUrl,
            title: '把检索入口留在正在工作的窗口里',
            body: '写到需要证据的那一刻，再把收藏带回当前稿件。',
            author: '纸屿 @zhiyu',
        });

        assert.equal(capture.object_key, 'status:42');
        assert.equal(capture.target_key, 'post/whole');
        assert.equal(capture.open_url, statusUrl);
        assert.equal(capture.coverage, 'full');
    });

    it('user saving a quote saves the quoted status, not the status in the address bar', () => {
        const capture = captureX(
            {
                url: statusUrl,
                title: '引用',
                body: '外层帖子',
                author: '外层作者',
                selectedStatusId: '77',
                selectedHandle: 'other',
                selectionText: '被引用的原话。',
            },
            '被引用的原话。'
        );

        assert.equal(capture.object_key, 'status:77');
        assert.equal(capture.open_url, 'https://x.com/other/status/77');
        assert.equal(capture.coverage, 'excerpt');
        assert.match(capture.target_key, /^excerpt:[0-9a-f]{8}\/whole$/u);
    });

    it('user gets the article identity from an X Article link', () => {
        assert.deepEqual(locateX('https://x.com/zhiyu/article/99'), {
            kind: 'article',
            id: '99',
            handle: 'zhiyu',
            openUrl: 'https://x.com/zhiyu/article/99',
        });

        const capture = captureX({
            url: 'https://x.com/i/article/99',
            title: '检索入口',
            body: '文章全文。',
            author: '纸屿',
        });

        assert.equal(capture.object_key, 'article:99');
        assert.equal(capture.target_key, 'article/whole');
        assert.equal(capture.open_precision, 'exact');
    });

    it('user gets the first sentence as the title when the post has none', () => {
        const capture = captureX({
            url: statusUrl,
            title: '',
            body: '第一句就是可辨认的标题。\n第二句继续。',
            author: '纸屿',
        });

        assert.equal(capture.title, '第一句就是可辨认的标题。');
    });

    it('user selecting text outside a tweet is refused instead of saving it as the status', () => {
        assert.throws(
            () =>
                captureX(
                    {
                        url: statusUrl,
                        title: '',
                        body: '帖子原文',
                        author: '纸屿',
                        selectionText: '输入框里的一段话',
                    },
                    '输入框里的一段话'
                ),
            /unsupported-selection/u
        );
    });

    it('user is refused outside a status or article page', () => {
        assert.equal(locateX('https://x.com/home'), null);
        assert.throws(
            () => captureX({ url: 'https://x.com/home', title: 'X', body: '时间线' }),
            /unsupported-page/u
        );
    });
});
