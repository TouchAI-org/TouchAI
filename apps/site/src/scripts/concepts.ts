// Alt+Space concept prototypes (/concepts/a|b|c). Each one rests on a readable
// final frame without JavaScript or with reduced motion, and only animates on screen.
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const phases = ['p-open', 'p-chip', 'p-ask', 'p-sent', 'p-close'];

function whenVisible(el: Element, start: () => void, stop: () => void) {
    if (reduceMotion || !('IntersectionObserver' in window)) return;
    let running = false;
    new IntersectionObserver(
        ([entry]) => {
            if (entry?.isIntersecting && !running) {
                running = true;
                start();
            } else if (!entry?.isIntersecting && running) {
                running = false;
                stop();
            }
        },
        { threshold: 0.35 }
    ).observe(el);
}

function timeline() {
    let timers: number[] = [];
    return {
        at: (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms)),
        clear: () => {
            timers.forEach(clearTimeout);
            timers = [];
        },
    };
}

// ---------- A · a desktop: summon over whatever is open, answer in place, back to work ----------
const deskQuestions: Record<string, string> = {
    doc: '改简洁一点',
    web: '三句话总结',
    sheet: '第 46 周环比多少？',
    chat: '回他：可以，周五上午',
};
const desk = document.querySelector<HTMLElement>('#conceptA');
const deskWin = document.querySelector<HTMLElement>('#caWin');
if (desk && deskWin) {
    const order = Object.keys(deskQuestions);
    const typed = deskWin.querySelector<HTMLElement>('.sw-typed')!;
    const clock = desk.querySelector<HTMLElement>('#caTime');
    const t = timeline();
    let index = 0;
    let started = 0;
    let tick = 0;
    const setClock = (s: number) => clock && (clock.textContent = s.toFixed(1));
    const finalFrame = () => {
        desk.dataset.app = 'doc';
        desk.classList.add('is-applied');
        deskWin.dataset.ctx = 'doc';
        deskWin.classList.remove(...phases);
        setClock(4.6);
    };
    const play = () => {
        const app = order[index % order.length]!;
        const question = deskQuestions[app]!;
        t.clear();
        desk.classList.remove('is-applied', 'key-open', 'key-close');
        desk.dataset.app = app;
        deskWin.dataset.ctx = app;
        deskWin.classList.remove(...phases);
        typed.textContent = '';
        setClock(0);
        t.at(700, () => desk.classList.add('key-open'));
        t.at(900, () => {
            started = performance.now();
            window.clearInterval(tick);
            tick = window.setInterval(() => setClock((performance.now() - started) / 1000), 100);
            deskWin.classList.add('p-open', 'p-chip');
        });
        t.at(1500, () => {
            desk.classList.remove('key-open');
            deskWin.classList.add('p-ask');
        });
        [...question].forEach((_, i) =>
            t.at(1600 + i * 75, () => (typed.textContent = question.slice(0, i + 1)))
        );
        const send = 1600 + question.length * 75 + 300;
        t.at(send, () => {
            typed.textContent = '';
            deskWin.classList.remove('p-ask');
            deskWin.classList.add('p-sent');
        });
        t.at(send + 2400, () => desk.classList.add('key-close'));
        t.at(send + 2600, () => {
            deskWin.classList.add('p-close');
            window.clearInterval(tick);
            setClock((performance.now() - started) / 1000);
            desk.classList.add('is-applied');
        });
        t.at(send + 3000, () => {
            desk.classList.remove('key-close');
            deskWin.classList.remove(...phases);
        });
        t.at(send + 4600, () => {
            index += 1;
            play();
        });
    };
    finalFrame();
    whenVisible(desk, play, () => {
        t.clear();
        window.clearInterval(tick);
        finalFrame();
    });
}

// ---------- B · the same question, two ways, racing side by side ----------
const race = document.querySelector<HTMLElement>('#conceptB');
if (race) {
    const lanes = Array.from(race.querySelectorAll<HTMLElement>('[data-lane]'));
    // Real seconds a careful person spends on each step; the demo plays at 4x.
    const steps: Record<string, number[]> = {
        old: [2, 3, 4, 8, 12, 2, 3],
        new: [1, 3, 1],
    };
    const SPEED = 4;
    const t = timeline();
    const finalFrame = () => {
        lanes.forEach((lane) => {
            const durations = steps[lane.dataset.lane!]!;
            lane.querySelectorAll('li').forEach((li) => li.classList.add('done'));
            lane.querySelector<HTMLElement>('[data-clock]')!.textContent = String(
                durations.reduce((a, b) => a + b, 0)
            );
            lane.style.setProperty('--p', '1');
            lane.classList.add('is-done');
        });
    };
    const play = () => {
        t.clear();
        let longest = 0;
        lanes.forEach((lane) => {
            const durations = steps[lane.dataset.lane!]!;
            const total = durations.reduce((a, b) => a + b, 0);
            const items = Array.from(lane.querySelectorAll('li'));
            const clock = lane.querySelector<HTMLElement>('[data-clock]')!;
            lane.classList.remove('is-done');
            items.forEach((li) => li.classList.remove('done', 'now'));
            lane.style.setProperty('--p', '0');
            clock.textContent = '0';
            let elapsed = 0;
            durations.forEach((seconds, i) => {
                t.at((elapsed * 1000) / SPEED + 400, () => items[i]?.classList.add('now'));
                elapsed += seconds;
                const end = elapsed;
                t.at((end * 1000) / SPEED + 400, () => {
                    items[i]?.classList.replace('now', 'done');
                    lane.style.setProperty('--p', String(end / total));
                });
            });
            for (let s = 1; s <= total; s += 1) {
                t.at((s * 1000) / SPEED + 400, () => (clock.textContent = String(s)));
            }
            t.at((total * 1000) / SPEED + 500, () => lane.classList.add('is-done'));
            longest = Math.max(longest, (total * 1000) / SPEED + 500);
        });
        t.at(longest + 3500, play);
    };
    finalFrame();
    whenVisible(race, play, () => {
        t.clear();
        finalFrame();
    });
}

// ---------- C · scroll through apps; the same shortcut works in each ----------
const tour = document.querySelector<HTMLElement>('#conceptC');
const tourWin = document.querySelector<HTMLElement>('#ccWin');
if (tour && tourWin) {
    const ids = Array.from(tour.querySelectorAll<HTMLElement>('[data-word]')).map(
        (el) => el.dataset.word!
    );
    const questions: Record<string, string> = {
        doc: '改简洁一点',
        web: '三句话总结',
        sheet: '算一下环比',
        chat: '帮我回一句',
        code: '为什么报错？',
    };
    const typed = tourWin.querySelector<HTMLElement>('.sw-typed')!;
    let current = '';
    let stage = -1;
    const render = (id: string, phase: number, typedFraction = 1) => {
        const q = questions[id] ?? '';
        typed.textContent = phase >= 2 ? q.slice(0, Math.ceil(q.length * typedFraction)) : '';
        if (id !== current) {
            current = id;
            tour.dataset.step = id;
            tourWin.dataset.ctx = id;
            tour.style.setProperty('--slot', String(ids.indexOf(id)));
        }
        if (phase === stage) return;
        stage = phase;
        tourWin.classList.toggle('p-open', phase >= 1);
        tourWin.classList.toggle('p-chip', phase >= 1);
        tourWin.classList.toggle('p-ask', phase >= 2);
    };
    if (reduceMotion || !window.matchMedia('(min-width: 961px)').matches) {
        render('doc', 2);
    } else {
        const onScroll = () => {
            const rect = tour.getBoundingClientRect();
            const span = tour.offsetHeight - window.innerHeight;
            const p = Math.min(0.9999, Math.max(0, -rect.top / Math.max(1, span)));
            const slice = p * ids.length;
            const index = Math.floor(slice);
            const local = slice - index;
            // Each app: arrive (0–.25), summon (.25–.45), type (.45–.85), hold.
            const phase = local < 0.25 ? 0 : local < 0.45 ? 1 : 2;
            render(ids[index]!, phase, Math.min(1, Math.max(0, (local - 0.45) / 0.35)));
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        onScroll();
    }
}
