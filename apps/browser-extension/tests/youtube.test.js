import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { resolveSelection } from '../src/capture.js';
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

    it('user saving from the toolbar keeps the whole video across a time link', () => {
        const capture = captureYouTube(
            {
                url: 'https://www.youtube.com/watch?v=abc123def45&t=2m30s',
                title: '从桌面搜索到引用一条资料',
                author: '纸屿工作室',
                body: '视频说明。',
                timeSeconds: 60,
            },
            '',
            { intent: 'parent' }
        );

        assert.equal(capture.target_key, 'video/whole');
        assert.equal(capture.coverage, 'full');
        assert.equal(capture.open_url, 'https://www.youtube.com/watch?v=abc123def45');
        assert.equal(capture.body, '视频说明。');
    });

    it('user gets the whole video and its visible description from the toolbar', () => {
        const capture = captureYouTube(
            {
                url: 'https://www.youtube.com/watch?v=abc123def45',
                title: '从桌面搜索到引用一条资料',
                author: '纸屿工作室',
                body: '时长 04:00。',
            },
            '',
            { intent: 'parent' }
        );

        assert.equal(capture.target_key, 'video/whole');
        assert.equal(capture.body, '时长 04:00。');
        assert.equal(capture.body_origin, '视频说明');
        assert.equal(capture.coverage, 'full');
        assert.equal(capture.open_url, 'https://www.youtube.com/watch?v=abc123def45');
    });

    it('user gets a video pointer when the page shows no description', () => {
        const capture = captureYouTube(
            { url: 'https://youtu.be/abc123def45', title: '演示', body: '' },
            '',
            { intent: 'parent' }
        );

        assert.equal(capture.target_key, 'video/whole');
        assert.equal(capture.coverage, 'pointer');
        assert.equal(capture.body, null);
    });

    it('user gets a time note from the player only when the time is valid', () => {
        const capture = captureYouTube(
            {
                url: 'https://www.youtube.com/watch?v=abc123def45&t=90',
                title: '演示',
                timeSeconds: 150.7,
            },
            '',
            { intent: 'time' }
        );

        assert.equal(capture.target_key, 'time:150/whole');
        assert.equal(capture.selector_value, '150');
        assert.equal(capture.coverage, 'pointer');
        assert.equal(capture.open_url, 'https://www.youtube.com/watch?v=abc123def45&t=150s');
    });

    it('user at the very first second still gets that moment', () => {
        const capture = captureYouTube(
            {
                url: 'https://www.youtube.com/watch?v=abc123def45&t=90',
                title: '演示',
                timeSeconds: 0,
            },
            '',
            { intent: 'time' }
        );

        assert.equal(capture.target_key, 'time:0/whole');
        assert.equal(capture.title, '0:00 · 演示');
    });

    it('user is refused a moment the player cannot show', () => {
        for (const timeSeconds of [null, undefined, Number.NaN, -1]) {
            assert.throws(
                () =>
                    captureYouTube(
                        {
                            url: 'https://www.youtube.com/watch?v=abc123def45&t=90',
                            title: '演示',
                            timeSeconds,
                        },
                        '',
                        { intent: 'time' }
                    ),
                /unsupported-selection/u,
                `for ${String(timeSeconds)}`
            );
        }
    });

    it('user saving a comment selection is refused instead of being called a time note', () => {
        const snapshot = {
            url: 'https://www.youtube.com/watch?v=abc123def45',
            title: '演示',
            timeSeconds: 90,
            selectionText: '评论区的一句话',
        };
        // The same shape is a savable passage on a page that saves ranges, so the refusal below
        // can only come from YouTube saving no selection at all.
        assert.equal(resolveSelection('评论区的一句话', snapshot, 'selection'), '评论区的一句话');
        assert.throws(
            () => captureYouTube(snapshot, '评论区的一句话', { intent: 'selection' }),
            /unsupported-selection/u
        );
    });

    it('user asking for a moment while an older selection stands gets that moment', () => {
        const capture = captureYouTube(
            {
                url: 'https://www.youtube.com/watch?v=abc123def45',
                title: '演示',
                timeSeconds: 90,
                selectionText: '评论区的一句话',
            },
            '评论区的一句话',
            { intent: 'time' }
        );

        assert.equal(capture.target_key, 'time:90/whole');
        assert.equal(capture.selector_value, '90');
        assert.equal(capture.body, null, 'a leftover range never becomes the saved body');
    });

    it('user is refused without the entry that asked for the save', () => {
        assert.throws(
            () =>
                captureYouTube(
                    { url: 'https://www.youtube.com/watch?v=abc123def45', title: '演示' },
                    ''
                ),
            /unsupported-selection/u
        );
    });
});
