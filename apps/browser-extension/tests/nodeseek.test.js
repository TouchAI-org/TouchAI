import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { captureNodeSeek, locateNodeSeek } from '../src/nodeseek.js';

describe('user saves a NodeSeek topic or one of its floors', () => {
    it('user gets one topic identity even on a later page', () => {
        assert.deepEqual(locateNodeSeek('https://www.nodeseek.com/post-42-2'), {
            topicId: '42',
            page: '2',
        });
        const capture = captureNodeSeek(
            {
                url: 'https://www.nodeseek.com/post-42-2',
                title: '配置实践',
                body: '第二页依然属于同一个主题。',
            },
            '',
            { intent: 'parent' }
        );

        assert.equal(capture.object_key, 'post:42');
        assert.equal(capture.open_url, 'https://www.nodeseek.com/post-42-2');
    });

    it('user gets the floor anchor only from a visible link on the same topic', () => {
        const capture = captureNodeSeek(
            {
                url: 'https://www.nodeseek.com/post-42-1',
                title: '配置实践',
                body: '首帖',
                floorUrl: 'https://www.nodeseek.com/post-42-1#floor-9',
                floorAuthor: '南风',
                selectionText: '这条补充值得单独留下。',
            },
            '这条补充值得单独留下。',
            { intent: 'selection' }
        );

        assert.equal(capture.target_key, 'floor:floor-9/whole');
        assert.equal(capture.open_url, 'https://www.nodeseek.com/post-42-1#floor-9');
        assert.equal(capture.open_precision, 'exact');
        assert.equal(capture.author, '南风');
    });

    it('user gets a topic excerpt when the page exposes no stable floor link', () => {
        const capture = captureNodeSeek(
            {
                url: 'https://www.nodeseek.com/post-42-1',
                title: '配置实践',
                body: '首帖',
                floorUrl: 'https://www.nodeseek.com/post-42-1',
                selectionText: '只有可见选段。',
            },
            '只有可见选段。',
            { intent: 'selection' }
        );

        assert.match(capture.target_key, /^excerpt:[0-9a-f]{8}\/whole$/u);
        assert.equal(capture.open_url, 'https://www.nodeseek.com/post-42-1');
        assert.equal(capture.open_precision, 'parent');
    });

    it('user is never sent to another topic through a fake floor link', () => {
        const capture = captureNodeSeek(
            {
                url: 'https://www.nodeseek.com/post-42-1',
                title: '配置实践',
                body: '首帖',
                floorUrl: 'https://www.nodeseek.com/post-99-1#floor-2',
                selectionText: '选段。',
            },
            '选段。',
            { intent: 'selection' }
        );

        assert.match(capture.target_key, /^excerpt:/u);
        assert.equal(capture.open_url, 'https://www.nodeseek.com/post-42-1');
    });
});
