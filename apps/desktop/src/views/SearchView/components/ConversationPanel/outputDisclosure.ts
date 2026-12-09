import {
    computed,
    inject,
    type InjectionKey,
    onScopeDispose,
    provide,
    type Ref,
    ref,
    watch,
    watchEffect,
} from 'vue';

interface OutputGrowth {
    holding: Readonly<Ref<boolean>>;
    track: (body: HTMLElement) => () => void;
}

const outputGrowthKey: InjectionKey<OutputGrowth> = Symbol('conversation-output-growth');

export function provideOutputGrowth(
    firstMessage: () => string | undefined,
    contentLimit: () => number | undefined,
    contentHeight: () => number
) {
    const releasedFor = ref<string>();
    const holding = computed(
        () => contentLimit() !== undefined && firstMessage() !== releasedFor.value
    );
    const bodies = new Set<HTMLElement>();
    let observer: ResizeObserver | undefined;

    function considerHeight(height: number) {
        const limit = contentLimit();
        if (!holding.value || limit === undefined || height <= 0) return;
        // The geometry owner rounds the complete panel up to a whole CSS pixel.
        let surplus = height - limit;
        // Live details will also disappear. Counting one as permanent could release its siblings early.
        for (const body of bodies) {
            if (Math.ceil(surplus) < 0) return;
            surplus -= body.getBoundingClientRect().height;
        }
        if (Math.ceil(surplus) >= 0) releasedFor.value = firstMessage();
    }

    provide(outputGrowthKey, {
        holding,
        track(body) {
            bodies.add(body);
            // A detail can shrink by exactly as much as the answer grows; the outer scroller
            // won't report a resize in that case, but the folded height has changed.
            observer ??= new ResizeObserver(() => {
                if (Number.isFinite(contentLimit())) considerHeight(contentHeight());
            });
            observer.observe(body);
            return () => {
                bodies.delete(body);
                observer?.unobserve(body);
                if (!bodies.size) {
                    observer?.disconnect();
                    observer = undefined;
                }
            };
        },
    });
    watch(
        contentLimit,
        (limit, previous) => {
            if (limit === undefined && previous !== undefined) releasedFor.value = firstMessage();
            else if (holding.value && Number.isFinite(limit)) considerHeight(contentHeight());
        },
        { flush: 'post' }
    );
    onScopeDispose(() => observer?.disconnect());
    return { holding, considerHeight };
}

export function useLiveOutputDisclosure(
    live: () => boolean,
    body: () => HTMLElement | null | undefined
) {
    const growth = inject(outputGrowthKey, null);
    const isExpanded = ref(live());
    const manual = ref(false);
    watch([live, () => growth?.holding.value ?? false], ([active, holding]) => {
        if (!manual.value && (active || !holding)) isExpanded.value = active;
    });
    if (growth) {
        watchEffect(
            (onCleanup) => {
                if (!growth.holding.value || (manual.value && isExpanded.value)) return;
                const element = body();
                if (element) onCleanup(growth.track(element));
            },
            { flush: 'sync' }
        );
    }
    function toggleExpanded() {
        manual.value = true;
        isExpanded.value = !isExpanded.value;
    }
    return { isExpanded, toggleExpanded };
}
