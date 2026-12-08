// SITE: the vendored components read `document` during setup (ApprovalWaitTime, useMotion). The homepage renders
// them to static HTML at build time, so give that render a document that is visible and has nothing in it.
const g = globalThis as Record<string, unknown>;
if (typeof g.document === 'undefined') {
    const noop = () => {};
    g.document = {
        visibilityState: 'visible',
        hidden: false,
        documentElement: { addEventListener: noop, removeEventListener: noop, style: {} },
        addEventListener: noop,
        removeEventListener: noop,
        querySelector: () => null,
    };
}
if (typeof g.getComputedStyle === 'undefined') {
    g.getComputedStyle = () => ({ getPropertyValue: () => '' });
}
export {};
