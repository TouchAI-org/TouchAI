const normalizeEndpoint = (value: string) => {
    if (!value) return '';
    try {
        const url = new URL(value);
        return /^https?:$/.test(url.protocol) ? url.href : '';
    } catch {
        return '';
    }
};

const endpoint = normalizeEndpoint(
    document.body.dataset.analyticsEndpoint ?? import.meta.env.PUBLIC_ANALYTICS_ENDPOINT ?? ''
);
let hasTrackedPageView = false;

const sendAnalytics = (type: string, detail: Record<string, string> = {}) => {
    if (!endpoint) return;

    const payload = JSON.stringify({
        type,
        href: window.location.href,
        path: window.location.pathname,
        title: document.title,
        lang: document.documentElement.lang,
        referrer: document.referrer || '',
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        ts: new Date().toISOString(),
        ...detail,
    });

    try {
        if (navigator.sendBeacon) {
            const sent = navigator.sendBeacon(
                endpoint,
                new Blob([payload], { type: 'application/json' })
            );
            if (sent) return;
        }
    } catch {
        // Fall through to fetch.
    }

    fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
        keepalive: true,
    }).catch(() => {});
};

const trackPageView = () => {
    if (hasTrackedPageView) return;
    hasTrackedPageView = true;
    sendAnalytics('pageview');
};

if (document.readyState === 'complete') {
    queueMicrotask(trackPageView);
} else {
    window.addEventListener('load', trackPageView, { once: true });
}

document.addEventListener('click', (event) => {
    const target =
        event.target instanceof Element
            ? event.target.closest<HTMLElement>('[data-analytics-event]')
            : null;
    const type = target?.dataset.analyticsEvent;
    if (!target || !type) return;

    sendAnalytics(type, {
        label: target.getAttribute('aria-label') || target.textContent?.trim() || '',
    });
});
