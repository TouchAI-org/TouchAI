import { inView, type AnimationSequence } from 'motion';
import { animateSequence } from 'motion/mini';
import type { ComparisonStep } from '../data/comparisonPaths';

const STEP = 1.2;
const LEAD_IN = 0.24;
const RESULT_HOLD = 1.65;
const DISSOLVE = 0.55;
const atStep = (index: number) => LEAD_IN + index * STEP;

const moves = {
    fade: { opacity: [0, 1] },
    rise: { opacity: [0, 1], transform: ['translateY(8px)', 'translateY(0px)'] },
    window: {
        opacity: [0, 1],
        transform: ['translateY(18px) scale(.95)', 'translateY(0px) scale(1)'],
    },
    recede: {
        opacity: [1, 0.4],
        transform: ['translateX(0%) scale(1)', 'translateX(-7%) scale(.96)'],
    },
    select: { backgroundSize: ['0% 100%', '100% 100%'] },
    write: { opacity: [0, 1], clipPath: ['inset(0 100% 0 0)', 'inset(0 0% 0 0)'] },
    deliver: { transform: ['translate(0px, 0px)', 'translate(3px, -5px)'] },
};
type Move = keyof typeof moves;
type Scene = ComparisonStep['frame'];
const pointerTarget: Record<Scene, string> = {
    tab: '32%, 49%',
    home: '53%, 49%',
    chat: '68%, 66%',
    document: '26%, 58%',
    copy: '65%, 58%',
    paste: '44%, 60%',
    compose: '62%, 70%',
    sent: 'calc(95% - 6rem), 80%',
    invoke: '22%, 62%',
};

function transition(
    sequence: AnimationSequence,
    element: Element,
    move: Move,
    enter: boolean,
    at: number,
    duration: number
) {
    const keyframes = Object.fromEntries(
        Object.entries(moves[move]).map(([name, pair]) => [
            name,
            enter ? pair : [...pair].reverse(),
        ])
    );
    sequence.push([element, keyframes, { at, duration, ease: 'easeInOut' }]);
}

function buildTimeline(root: HTMLElement) {
    const lanes = Array.from(root.querySelectorAll('article'), (card) => ({
        card,
        steps: Array.from(card.querySelectorAll<HTMLElement>('.path-steps li')),
    }));
    const resetAt = atStep(Math.max(...lanes.map(({ steps }) => steps.length))) + RESULT_HOLD;
    const sequence: AnimationSequence = [];

    for (const { card, steps } of lanes) {
        const finishAt = atStep(steps.length);
        const scenes = steps.map((step) => step.dataset.frame as Scene);

        // Shared layers stay in place across adjacent actions, including the final result hold.
        for (const layer of card.querySelectorAll<HTMLElement>('[data-during]')) {
            const during = layer.dataset.during!.split(' ');
            const move = (layer.dataset.move ?? 'fade') as Move;
            const delay = move === 'write' ? 0.28 : 0.06;
            const enterTime = move === 'select' || move === 'write' ? 0.72 : 0.48;
            let active = false;
            scenes.forEach((scene, index) => {
                const next = during.includes(scene);
                if (active === next) return;
                transition(
                    sequence,
                    layer,
                    move,
                    next,
                    atStep(index) + delay,
                    next ? enterTime : 0.34
                );
                active = next;
            });
            if (active) transition(sequence, layer, move, false, resetAt, 0.32);
        }

        const pointer = card.querySelector('.scene-pointer');
        let position = '22%, 62%';
        steps.forEach((caption, index) => {
            const start = atStep(index);
            const end = index + 1 === steps.length ? resetAt : atStep(index + 1);
            transition(sequence, caption, 'rise', true, start, 0.28);
            transition(sequence, caption, 'fade', false, end - 0.12, 0.18);
            const keys = caption.querySelector('[data-slot="kbd-group"]');
            if (keys)
                sequence.push([
                    keys,
                    { transform: ['translateY(0px)', 'translateY(2px)', 'translateY(0px)'] },
                    { at: start + 0.35, duration: 0.32 },
                ]);
            if (!pointer) return;
            const target = pointerTarget[scenes[index]!];
            sequence.push([
                pointer,
                { transform: [`translate(${position})`, `translate(${target})`] },
                { at: start, duration: STEP * 0.8, ease: 'easeInOut' },
            ]);
            position = target;
        });
        if (pointer)
            sequence.push([
                pointer,
                { transform: [`translate(${position})`, 'translate(22%, 62%)'] },
                { at: resetAt, duration: 0.32 },
            ]);

        const meter = card.querySelector('.path-meter > span')!;
        sequence.push([
            meter,
            { transform: ['scaleX(0)', 'scaleX(1)'] },
            { at: LEAD_IN, duration: steps.length * STEP, ease: 'linear' },
        ]);
        sequence.push([
            meter,
            { transform: ['scaleX(1)', 'scaleX(0)'] },
            { at: resetAt, duration: 0.32 },
        ]);

        // Reveal each total when its own question has been sent. Reset both scenes behind the glass.
        const glass = card.querySelector('.path-result')!;
        const count = glass.firstElementChild!;
        transition(sequence, glass, 'fade', true, finishAt, DISSOLVE);
        sequence.push([
            count,
            {
                opacity: [0, 1, 1],
                transform: [
                    'translateY(14px) scale(.72) rotate(5deg)',
                    'translateY(-2px) scale(1.1) rotate(-2deg)',
                    'translateY(0px) scale(1) rotate(0deg)',
                ],
            },
            {
                at: finishAt + 0.04,
                duration: 0.48,
                times: [0, 0.54, 1],
                ease: ['easeOut', 'easeInOut'],
            },
        ]);
        transition(sequence, count, 'fade', false, resetAt + 0.34, DISSOLVE);
        transition(sequence, glass, 'fade', false, resetAt + 0.34, DISSOLVE);
    }
    return animateSequence(sequence, { repeat: Infinity });
}

function mountComparison(root: HTMLElement) {
    const marker = root.querySelector('.race-vs');
    if (!marker || !window.IntersectionObserver || !Element.prototype.animate) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let timeline: ReturnType<typeof buildTimeline> | undefined;
    let seenStart = false;
    let inViewport = false;

    function sync() {
        if (reduced.matches) {
            timeline?.cancel();
            timeline = undefined;
            delete root.dataset.mode;
            return;
        }
        root.dataset.mode = 'animation';
        if (seenStart && inViewport && !document.hidden) {
            timeline ??= buildTimeline(root);
            timeline.play();
        } else timeline?.pause();
    }

    const stopStart = inView(
        marker,
        () => {
            seenStart = true;
            sync();
        },
        { margin: '-60px 0px -32px 0px' }
    );
    const stopVisibility = inView(root, () => {
        inViewport = true;
        sync();
        return () => {
            inViewport = false;
            sync();
        };
    });
    reduced.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => {
        stopStart();
        stopVisibility();
        document.removeEventListener('visibilitychange', sync);
        reduced.removeEventListener('change', sync);
        timeline?.cancel();
        delete root.dataset.mode;
    };
}

class PathComparison extends HTMLElement {
    private release?: () => void;
    connectedCallback() {
        this.release = mountComparison(this);
    }
    disconnectedCallback() {
        this.release?.();
    }
}

if (!customElements.get('touchai-path-comparison')) {
    customElements.define('touchai-path-comparison', PathComparison);
}
