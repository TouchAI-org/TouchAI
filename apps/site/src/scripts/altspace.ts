// Alt+Space section on the homepage. One render(app, phase) drives every frame:
//   0 arrive · 1 veil alone · 2 Alt+Space centred · 3 window (keys gone) · 4 typing
//   5 answer grows out from the middle · 6 window hides / veil off · 7 applied in place
// Wide screens: scroll position picks app and phase. Small screens: a calm timed loop
// while on screen. Reduced motion / no JS: rests on the first answer.
const tour = document.querySelector<HTMLElement>('#altTour');
const win = document.querySelector<HTMLElement>('#altWin');

if (tour && win) {
    const ids = Array.from(tour.querySelectorAll<HTMLElement>('[data-word]')).map(
        (el) => el.dataset.word!
    );
    const apps = new Map(
        Array.from(tour.querySelectorAll<HTMLElement>('.app')).map((el) => [el.dataset.app!, el])
    );
    // Each chip carries its question (data-question), so the language switch updates it in place.
    const question = (id: string) =>
        win.querySelector<HTMLElement>(`.sw-att[data-chip="${id}"]`)?.dataset.question ?? '';
    const typed = win.querySelector<HTMLElement>('.sw-typed')!;
    let last = '';

    const render = (id: string, phase: number, typedFraction = 1) => {
        const q = question(id);
        typed.textContent = phase === 4 ? q.slice(0, Math.ceil(q.length * typedFraction)) : '';
        const key = `${id}:${phase}`;
        if (key === last && phase !== 4) return;
        last = key;
        const index = ids.indexOf(id);
        tour.dataset.step = id;
        tour.style.setProperty('--slot', String(index));
        win.dataset.ctx = id;
        // Veil from the moment the mask drops until the window has left.
        const veiled = phase >= 1 && phase <= 5;
        tour.classList.toggle('is-summoned', veiled);
        // Keys alone in the centre: after the veil, before the window.
        tour.classList.toggle('key-show', phase === 2);
        tour.classList.toggle('key-open', phase === 2);
        tour.classList.toggle('key-close', false);
        const open = phase >= 3 && phase <= 5;
        win.classList.toggle('p-open', open);
        win.classList.toggle('p-chip', phase === 3 || phase === 4);
        win.classList.toggle('p-ask', phase === 4);
        win.classList.toggle('p-sent', phase === 5);
        win.classList.toggle('p-close', phase === 6);
        ids.forEach((other, i) =>
            apps.get(other)?.classList.toggle('is-done', i < index || (i === index && phase >= 6))
        );
    };

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const wide = window.matchMedia('(min-width: 961px)').matches;

    if (reduceMotion) {
        render('doc', 5);
    } else if (wide) {
        const onScroll = () => {
            const rect = tour.getBoundingClientRect();
            const span = tour.offsetHeight - window.innerHeight;
            const p = Math.min(0.9999, Math.max(0, -rect.top / Math.max(1, span)));
            const slice = p * ids.length;
            const index = Math.floor(slice);
            const local = slice - index;
            // Per app: arrive · veil · keys · window · typing · answer · leave · applied.
            const phase =
                local < 0.08
                    ? 0
                    : local < 0.18
                      ? 1
                      : local < 0.34
                        ? 2
                        : local < 0.46
                          ? 3
                          : local < 0.6
                            ? 4
                            : local < 0.8
                              ? 5
                              : local < 0.9
                                ? 6
                                : 7;
            render(ids[index]!, phase, Math.min(1, Math.max(0, (local - 0.46) / 0.12)));
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onScroll);
        onScroll();
    } else {
        let timers: number[] = [];
        const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
        const stop = () => {
            timers.forEach(clearTimeout);
            timers = [];
        };
        const play = (index: number) => {
            stop();
            const id = ids[index % ids.length]!;
            const q = question(id);
            render(id, 0);
            at(400, () => render(id, 1));
            at(1100, () => render(id, 2));
            at(2600, () => render(id, 3));
            [...q].forEach((_, i) => at(3200 + i * 70, () => render(id, 4, (i + 1) / q.length)));
            const send = 3200 + q.length * 70 + 300;
            at(send, () => render(id, 5));
            at(send + 2800, () => render(id, 6));
            at(send + 3400, () => render(id, 7));
            at(send + 4800, () => play(index + 1));
        };
        render('doc', 5);
        let running = false;
        new IntersectionObserver(
            ([entry]) => {
                if (entry?.isIntersecting && !running) {
                    running = true;
                    play(0);
                } else if (!entry?.isIntersecting && running) {
                    running = false;
                    stop();
                    render('doc', 5);
                }
            },
            { threshold: 0.35 }
        ).observe(tour);
    }
}
