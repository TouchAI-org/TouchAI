import { scroll } from 'motion';

export function setupShowcaseScroll(track, count, selectScene) {
    if (!track) return { goTo: () => false };
    const demo = track.querySelector('.demo');
    const eligible = matchMedia('(min-height: 700px) and (prefers-reduced-motion: no-preference)');
    let stopScroll;
    let frame = 0;
    let suspended = false;
    let stickyTop = 0;

    const reset = () => {
        stopScroll?.();
        stopScroll = null;
        delete track.dataset.pinned;
    };

    const bind = () => {
        frame = 0;
        reset();
        if (suspended || !eligible.matches) return;
        track.dataset.pinned = '';
        stickyTop = parseFloat(getComputedStyle(demo).top);
        stopScroll = scroll(
            (progress) => {
                const position = Math.min(count, Math.max(0, progress * count));
                const index = Math.min(count - 1, Math.floor(position));
                selectScene(index, position - index);
            },
            {
                target: track,
                offset: [`start ${stickyTop}px`, `end ${stickyTop + demo.offsetHeight}px`],
            }
        );
    };

    const schedule = () => {
        if (!suspended && !frame) frame = requestAnimationFrame(bind);
    };
    const resize = new ResizeObserver(schedule);
    const onHide = () => {
        suspended = true;
        cancelAnimationFrame(frame);
        frame = 0;
        stopScroll?.();
        stopScroll = null;
        resize.disconnect();
        eligible.removeEventListener('change', schedule);
        removeEventListener('resize', schedule);
    };
    const onShow = () => {
        if (!suspended) return;
        suspended = false;
        resize.observe(demo);
        eligible.addEventListener('change', schedule);
        addEventListener('resize', schedule, { passive: true });
        schedule();
    };

    resize.observe(demo);
    eligible.addEventListener('change', schedule);
    addEventListener('resize', schedule, { passive: true });
    addEventListener('pagehide', onHide);
    addEventListener('pageshow', onShow);
    bind();

    return {
        goTo(index) {
            if (!stopScroll) return false;
            const start = track.getBoundingClientRect().top + scrollY - stickyTop;
            const distance = track.offsetHeight - demo.offsetHeight;
            // Direct selection starts in that reading interval; the next wheel gesture continues it.
            scrollTo({ top: start + (distance * (index + 0.5)) / count, behavior: 'instant' });
            return true;
        },
    };
}
