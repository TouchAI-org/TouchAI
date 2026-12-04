import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { captureYouTube, locateYouTube } from '../src/youtube.js';

describe('user saves a YouTube video or one moment', () => {
    it('user gets one video identity from watch, Shorts and short links', () => {
        for (const url of [
            'https://www.youtube.com/watch?v=abc123def45',
            'https://www.youtube.com/shorts/abc123def45',
            'https://youtu.be/abc123def45',
        ]) {
            assert.equal(locateYouTube(url)?.videoId, 'abc123def45');
        }
    });

    it('user gets a time note when the share link already contains a time', () => {
        const capture = captureYouTube({
            url: 'https://www.youtube.com/watch?v=abc123def45&t=2m30s',
            title: '从桌面搜索到引用一条资料',
            author: '纸屿工作室',
            body: '视频说明。',
        });

        assert.equal(capture.target_key, 'time:150/whole');
        assert.equal(capture.title, '2:30 · 从桌面搜索到引用一条资料');
        assert.equal(capture.open_url, 'https://www.youtube.com/watch?v=abc123def45&t=150s');
        assert.equal(capture.coverage, 'pointer');
        assert.equal(capture.body, null);
    });

    it('user gets the whole video and its visible description from the toolbar', () => {
        const capture = captureYouTube({
            url: 'https://www.youtube.com/watch?v=abc123def45',
            title: '从桌面搜索到引用一条资料',
            author: '纸屿工作室',
            body: '时长 04:00。',
        });

        assert.equal(capture.target_key, 'video/whole');
        assert.equal(capture.body, '时长 04:00。');
        assert.equal(capture.body_origin, '视频说明');
        assert.equal(capture.coverage, 'full');
        assert.equal(capture.open_url, 'https://www.youtube.com/watch?v=abc123def45');
    });

    it('user gets a time note from the player only when the time is valid', () => {
        const capture = captureYouTube(
            {
                url: 'https://www.youtube.com/watch?v=abc123def45',
                title: '演示',
                timeSeconds: 150.7,
            },
            '',
            { time: true }
        );

        assert.equal(capture.target_key, 'time:150/whole');
        assert.equal(capture.selector_value, '150');
    });

    it('user saving a comment selection is refused instead of being called a time note', () => {
        assert.throws(
            () =>
                captureYouTube(
                    {
                        url: 'https://www.youtube.com/watch?v=abc123def45',
                        title: '演示',
                        selectionText: '评论区的一句话',
                    },
                    '评论区的一句话'
                ),
            /unsupported-selection/u
        );
    });
});
