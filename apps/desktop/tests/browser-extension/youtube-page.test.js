import { afterEach, describe, expect, it } from 'vitest';

import { captureYouTube, readYouTubePage } from '../../../browser-extension/src/youtube.js';

const originalTitle = document.title;

afterEach(() => {
    document.body.innerHTML = '';
    document.title = originalTitle;
});

function capturePage() {
    return captureYouTube(
        { ...readYouTubePage(), url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' },
        '',
        { intent: 'parent' }
    );
}

describe('given a video page also contains hidden player headings', () => {
    it('user saves the current video and gets its displayed title despite an earlier empty heading', () => {
        document.title = 'Me at the zoo - YouTube';
        document.body.innerHTML = `
            <div hidden><h1 class="ytdMiniplayerInfoBarTitle"></h1><h1></h1></div>
            <ytd-watch-metadata><h1><yt-formatted-string>Me at the zoo</yt-formatted-string></h1></ytd-watch-metadata>
        `;

        expect(capturePage().title).toBe('Me at the zoo');
    });

    it('user saves the current video and gets its title rather than a hidden previous video title', () => {
        document.title = 'Current video - YouTube';
        document.body.innerHTML = `
            <div hidden><h1>Previous video</h1></div>
            <ytd-watch-metadata><h1>Current video</h1></ytd-watch-metadata>
        `;

        expect(capturePage().title).toBe('Current video');
    });

    it('user saves a page with an empty video heading and gets the browser title', () => {
        document.title = 'Current video - YouTube';
        document.body.innerHTML = '<ytd-watch-metadata><h1> </h1></ytd-watch-metadata>';

        expect(capturePage().title).toBe('Current video');
    });

    it('user saves a video in the older page layout and gets its displayed title', () => {
        document.title = '';
        document.body.innerHTML = `
            <div hidden><h1></h1></div>
            <ytd-video-primary-info-renderer><h1>Older layout video</h1></ytd-video-primary-info-renderer>
        `;

        expect(capturePage().title).toBe('Older layout video');
    });

    it('user cannot save a page when both the video title and browser title are empty', () => {
        document.title = '';
        document.body.innerHTML = '<ytd-watch-metadata><h1></h1></ytd-watch-metadata>';

        expect(capturePage).toThrow('missing-title');
    });
});
