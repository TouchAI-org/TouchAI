/*! Aurora (c) 2026 David Haz / React Bits. https://reactbits.dev/backgrounds/aurora
 * Adapted for Astro. MIT + Commons Clause; notice at /licenses/react-bits.txt.
 */
import { FRAGMENT, MAX_STOPS, VERTEX } from './shaders.js';

const INTRO_SECONDS = 2.4;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// The field has broad curves; a small mesh preserves them without per-pixel noise work.
function createMesh(columns, rows) {
    const points = [];
    for (let row = 0; row < rows; row++) {
        const bottom = (row / rows) * 2 - 1;
        const top = ((row + 1) / rows) * 2 - 1;
        if (row) points.push(1, bottom, -1, bottom);
        for (let column = 0; column <= columns; column++) {
            const x = (column / columns) * 2 - 1;
            points.push(x, bottom, x, top);
        }
    }
    return new Float32Array(points);
}

function mountFallback(container, settings) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let visible = true;
    container.dataset.renderer = 'css';
    const update = () =>
        container.toggleAttribute(
            'data-active',
            visible &&
                !document.hidden &&
                !reduce.matches &&
                !settings.paused &&
                settings.time === undefined
        );
    const observer = new IntersectionObserver((entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        update();
    });
    observer.observe(container);
    reduce.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    update();
    return () => {
        observer.disconnect();
        reduce.removeEventListener('change', update);
        document.removeEventListener('visibilitychange', update);
        delete container.dataset.active;
        delete container.dataset.renderer;
    };
}

const toOklch = (rgb) => {
    const [r, g, b] = rgb.map((c) =>
        c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
    );
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const lab = [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
    return [lab[0], Math.hypot(lab[1], lab[2]), Math.atan2(lab[2], lab[1])];
};

const unwrapHues = (stops) => {
    const known = stops.findIndex((stop) => stop[1] > 0.02);
    let previous = known === -1 ? 0 : stops[known][2];
    return stops.map((stop) => {
        let hue = stop[1] > 0.02 ? stop[2] : previous;
        while (hue - previous > Math.PI) hue -= Math.PI * 2;
        while (hue - previous < -Math.PI) hue += Math.PI * 2;
        previous = hue;
        return [stop[0], stop[1], hue];
    });
};

function compile(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
    console.warn('Aurora shader unavailable:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
}

function createPipeline(gl, lowPower) {
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
    const program = gl.createProgram();
    const buffer = gl.createBuffer();
    const vao = gl.createVertexArray();
    const destroy = () => {
        if (program) gl.deleteProgram(program);
        if (buffer) gl.deleteBuffer(buffer);
        if (vao) gl.deleteVertexArray(vao);
    };
    if (vertex && fragment && program) {
        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.bindAttribLocation(program, 0, 'aPosition');
        gl.linkProgram(program);
    }
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
    if (
        !vertex ||
        !fragment ||
        !program ||
        !buffer ||
        !vao ||
        !gl.getProgramParameter(program, gl.LINK_STATUS)
    ) {
        console.warn('Aurora is using its CSS background because WebGL initialization failed.');
        destroy();
        return null;
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const mesh = lowPower ? createMesh(40, 20) : createMesh(64, 32);
    gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const uniforms = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
        const info = gl.getActiveUniform(program, i);
        if (info)
            uniforms[info.name.replace('[0]', '')] = gl.getUniformLocation(program, info.name);
    }
    return { program, vao, uniforms, destroy, vertexCount: mesh.length / 2 };
}

function mountAurora(container) {
    const original = container.querySelector('canvas');
    // A removed canvas can retain a lost context; each connection gets its own lifetime.
    const canvas = original.cloneNode();
    original.replaceWith(canvas);
    const settings = JSON.parse(container.dataset.settings);
    // TouchAI site: a light-mode aurora follows the page theme (html[data-theme], switched by
    // scripts/switches.ts) — the additive glow reads right on the dark canvas.
    const themeAware = settings.lightMode;
    const isDark = () => document.documentElement.dataset.theme === 'dark';
    if (themeAware) settings.lightMode = !isDark();
    const gl = canvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'low-power',
        // A decorative shader must not fall back to expensive CPU rendering.
        failIfMajorPerformanceCaveat: true,
    });
    if (!gl) return mountFallback(container, settings);
    // Chromium can accept the performance flag even when ANGLE uses SwiftShader.
    const rendererInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = rendererInfo ? gl.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL) : '';
    if (/swiftshader|llvmpipe|softpipe|software rasterizer/i.test(renderer)) {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return mountFallback(container, settings);
    }

    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const coarse = matchMedia('(pointer: coarse)');
    const lowPower =
        coarse.matches ||
        (navigator.hardwareConcurrency || 8) <= 4 ||
        (navigator.deviceMemory || 8) <= 4;
    const frameInterval = 1000 / (lowPower ? 24 : 30);
    let pixelBudget = lowPower ? 80000 : 180000;
    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const colors = getComputedStyle(container);
    const parse = (value) => {
        const token = /^var\((--[\w-]+)\)$/.exec(value);
        if (token) value = colors.getPropertyValue(token[1]).trim();
        if (!probe) return [1, 1, 1];
        probe.clearRect(0, 0, 1, 1);
        probe.fillStyle = '#ffffff';
        probe.fillStyle = value;
        probe.fillRect(0, 0, 1, 1);
        return [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3).map((c) => c / 255);
    };
    const palette = new Float32Array(MAX_STOPS * 3);
    unwrapHues(settings.stops.map((color) => toOklch(parse(color)))).forEach((stop, index) =>
        palette.set(stop, index * 3)
    );
    const view = { width: 1, height: 1 };
    const pointer = { x: 0, y: 0, inside: false };
    const state = { clock: 0, px: 0, py: 0.5, reach: 0, reveal: settings.intro ? 0 : 1 };
    let pipeline = null;
    let raf = 0;
    let last = 0;
    let lastTick = 0;
    let observedTime = 0;
    let observedFrames = 0;
    let visible = true;
    let needsStillFrame = true;
    let disposeFallback;
    const still = () => settings.paused || reduce.matches || settings.time !== undefined;

    const stop = () => {
        cancelAnimationFrame(raf);
        raf = 0;
        last = 0;
        lastTick = 0;
    };

    const render = () => {
        if (!pipeline || gl.isContextLost()) return;
        const u = pipeline.uniforms;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(pipeline.program);
        gl.bindVertexArray(pipeline.vao);
        gl.uniform2f(u.uResolution, canvas.width, canvas.height);
        gl.uniform1f(
            u.uTime,
            settings.time !== undefined ? settings.time * settings.speed * 0.1 : state.clock
        );
        gl.uniform3f(u.uPointer, state.px, state.py, state.reach);
        gl.uniform1f(u.uReveal, 1 - Math.pow(1 - state.reveal, 3));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, pipeline.vertexCount);
        needsStillFrame = false;
        container.dataset.ready = '';
    };

    const frame = (now) => {
        raf = 0;
        if (!pipeline || !visible || document.hidden) return;
        if (lastTick && now - lastTick < frameInterval) {
            wake();
            return;
        }
        const elapsed = last ? (now - last) / 1000 : frameInterval / 1000;
        const dt = clamp(elapsed, 0.0005, 0.1);
        lastTick = lastTick ? now - ((now - lastTick) % frameInterval) : now;
        last = now;
        if (still()) {
            state.reveal = 1;
            render();
            last = 0;
            return;
        }
        state.clock += elapsed * settings.speed;
        observedTime += elapsed;
        observedFrames++;
        if (observedFrames >= 36) {
            if (
                observedTime / observedFrames > (frameInterval / 1000) * 1.35 &&
                pixelBudget > 45000
            ) {
                pixelBudget = Math.max(45000, Math.floor(pixelBudget * 0.65));
                resize();
            }
            observedFrames = 0;
            observedTime = 0;
        }
        const engaged = settings.mouseInteraction && pointer.inside && !coarse.matches;
        const follow = 1 - Math.exp(-dt / 0.6);
        if (engaged) {
            state.px += ((pointer.x - view.width / 2) / view.height - state.px) * follow;
            const y = pointer.y / view.height;
            state.py += ((settings.flip ? 1 - y : y) - state.py) * follow;
        }
        state.reach +=
            ((engaged ? 1 : 0) - state.reach) * (1 - Math.exp(-dt / (engaged ? 0.9 : 1.4)));
        state.reveal = settings.intro ? Math.min(1, state.reveal + dt / INTRO_SECONDS) : 1;
        render();
        wake();
    };

    function wake() {
        if (!raf && pipeline && visible && !document.hidden && (!still() || needsStillFrame))
            raf = requestAnimationFrame(frame);
    }

    const resize = () => {
        view.width = Math.max(1, container.clientWidth);
        view.height = Math.max(1, container.clientHeight);
        const ratio = Math.min(
            settings.dpr || devicePixelRatio || 1,
            2,
            Math.sqrt(pixelBudget / (view.width * view.height))
        );
        const width = Math.max(1, Math.floor(view.width * ratio));
        const height = Math.max(1, Math.floor(view.height * ratio));
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
            needsStillFrame = true;
        }
        wake();
    };

    const initialize = () => {
        needsStillFrame = true;
        disposeFallback?.();
        disposeFallback = null;
        pipeline = createPipeline(gl, lowPower);
        if (pipeline) {
            container.dataset.renderer = 'webgl';
            const u = pipeline.uniforms;
            gl.useProgram(pipeline.program);
            gl.uniform3fv(u.uStops, palette);
            gl.uniform1i(u.uStopCount, settings.stops.length);
            gl.uniform1f(u.uAmplitude, settings.amplitude);
            gl.uniform1f(u.uBlend, settings.blend);
            gl.uniform1f(u.uHeight, settings.height);
            gl.uniform1f(u.uScale, settings.scale);
            gl.uniform1f(u.uGlow, settings.glow);
            gl.uniform1f(u.uBrightness, settings.brightness);
            gl.uniform1i(u.uLayers, settings.layers);
            gl.uniform1f(u.uFlip, settings.flip);
            gl.uniform1f(u.uOpacity, settings.opacity);
            gl.uniform1f(u.uLightMode, settings.lightMode ? 1 : 0);
            resize();
        } else disposeFallback = mountFallback(container, settings);
    };

    const onPointerMove = (event) => {
        if (still() || !visible || !settings.mouseInteraction || event.pointerType !== 'mouse')
            return;
        const rect = container.getBoundingClientRect();
        pointer.x = event.clientX - rect.left;
        pointer.y = event.clientY - rect.top;
        pointer.inside =
            pointer.x >= 0 && pointer.y >= 0 && pointer.x <= rect.width && pointer.y <= rect.height;
    };
    const onPointerLeave = () => {
        pointer.inside = false;
    };
    const onVisibility = () => {
        stop();
        wake();
    };
    const onPreference = () => {
        pointer.inside = false;
        state.reach = 0;
        needsStillFrame = true;
        stop();
        wake();
    };
    const onTheme = () => {
        settings.lightMode = !isDark();
        if (pipeline) {
            gl.useProgram(pipeline.program);
            gl.uniform1f(pipeline.uniforms.uLightMode, settings.lightMode ? 1 : 0);
        }
        needsStillFrame = true;
        stop();
        wake();
    };
    const onContextLost = (event) => {
        event.preventDefault();
        stop();
        pipeline?.destroy();
        pipeline = null;
        delete container.dataset.ready;
        disposeFallback = mountFallback(container, settings);
    };

    const resizeObserver = new ResizeObserver(resize);
    const intersection = new IntersectionObserver((entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        stop();
        if (visible) wake();
    });
    resizeObserver.observe(container);
    intersection.observe(container);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('visibilitychange', onVisibility);
    reduce.addEventListener('change', onPreference);
    coarse.addEventListener('change', onPreference);
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', initialize);
    if (themeAware) document.addEventListener('touchai:theme', onTheme);
    initialize();

    return () => {
        stop();
        resizeObserver.disconnect();
        intersection.disconnect();
        window.removeEventListener('pointermove', onPointerMove);
        document.documentElement.removeEventListener('pointerleave', onPointerLeave);
        document.removeEventListener('visibilitychange', onVisibility);
        reduce.removeEventListener('change', onPreference);
        coarse.removeEventListener('change', onPreference);
        canvas.removeEventListener('webglcontextlost', onContextLost);
        canvas.removeEventListener('webglcontextrestored', initialize);
        document.removeEventListener('touchai:theme', onTheme);
        pipeline?.destroy();
        disposeFallback?.();
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        delete container.dataset.ready;
        delete container.dataset.renderer;
    };
}

class AuroraElement extends HTMLElement {
    connectedCallback() {
        this.observer = new IntersectionObserver(([entry]) => {
            cancelAnimationFrame(this.frame);
            clearTimeout(this.timer);
            if (!entry.isIntersecting) return;
            // Defer shader compilation until the visible server-rendered Hero has painted.
            this.frame = requestAnimationFrame(() => {
                this.timer = setTimeout(() => {
                    // Initial fragment navigation can move the Hero after the observer fires.
                    const { top, bottom } = this.getBoundingClientRect();
                    if (bottom < 0 || top > innerHeight) return;
                    this.observer.disconnect();
                    this.dispose = mountAurora(this);
                }, 0);
            });
        });
        this.observer.observe(this);
    }

    disconnectedCallback() {
        this.observer.disconnect();
        cancelAnimationFrame(this.frame);
        clearTimeout(this.timer);
        this.dispose?.();
        this.dispose = null;
    }
}

if (!customElements.get('touchai-aurora')) customElements.define('touchai-aurora', AuroraElement);
