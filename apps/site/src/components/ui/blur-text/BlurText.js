/*! BlurText (c) 2026 David Haz / React Bits. https://reactbits.dev/text-animations/blur-text
 * Blur preset adapted for Astro with Motion. MIT + Commons Clause;
 * notice at /licenses/react-bits.txt.
 */
import { inView, spring } from 'motion';
import { animate } from 'motion/mini';

const AXES = {
    top: ['y', -1],
    bottom: ['y', 1],
    left: ['x', -1],
    right: ['x', 1],
};

function mountBlurText(element) {
    const root = document.documentElement;
    if (!root.dataset.blur || element.hasAttribute('data-settled')) return () => {};
    const pieces = [...element.querySelectorAll('.blur-text-piece')];
    const settings = JSON.parse(element.dataset.settings);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const [axis, sign] = AXES[settings.direction] || AXES.top;
    let controls = [];
    let stopObserving;
    let disposed = false;

    const settle = () => {
        stopObserving?.();
        reduce.removeEventListener('change', onPreference);
        element.dataset.settled = '';
        controls = [];
        for (const piece of pieces) {
            piece.style.removeProperty('opacity');
            piece.style.removeProperty('filter');
            piece.style.removeProperty('transform');
        }
        delete element.dataset.playing;
    };

    const finish = () => {
        stopObserving?.();
        element.dataset.settled = '';
        if (!controls.length) settle();
        // Complete instead of stopping: stop() preserves the interrupted blur/opacity.
        else controls.forEach((control) => control.complete());
    };

    const play = () => {
        if (disposed || reduce.matches) return;
        // A restored scroll position can keep the heading offscreen until after the fallback.
        if (!root.dataset.blur) return settle();
        root.dataset.blur = 'ready';
        element.dataset.playing = '';
        try {
            pieces.forEach((piece, index) => {
                const delay = index * settings.delay;
                controls.push(
                    animate(
                        piece,
                        {
                            filter: [`blur(${settings.blur}px)`, 'blur(0px)'],
                            opacity: [0, 1],
                            transform: [
                                `translate${axis.toUpperCase()}(${sign * settings.distance}px)`,
                                'none',
                            ],
                        },
                        {
                            duration: settings.stepDuration * 2,
                            delay,
                            ease: 'linear',
                            transform: {
                                type: spring,
                                visualDuration: settings.stepDuration,
                                bounce: 0.35,
                                delay,
                            },
                        }
                    )
                );
            });
        } catch (error) {
            console.warn('BlurText is showing its static heading:', error);
            finish();
        }
        Promise.all(controls.map((control) => control.finished)).then(settle);
    };

    const onPreference = () => {
        if (reduce.matches) finish();
    };
    reduce.addEventListener('change', onPreference);
    if (!reduce.matches && pieces.length && settings.stepDuration > 0) {
        stopObserving = inView(element, play, {
            amount: settings.threshold,
            margin: settings.rootMargin,
        });
    } else settle();

    return () => {
        disposed = true;
        finish();
        reduce.removeEventListener('change', onPreference);
    };
}

class BlurTextElement extends HTMLElement {
    connectedCallback() {
        this.dispose?.();
        this.dispose = mountBlurText(this);
    }

    disconnectedCallback() {
        this.dispose?.();
        this.dispose = null;
    }
}

if (!customElements.get('touchai-blur-text')) {
    customElements.define('touchai-blur-text', BlurTextElement);
}
