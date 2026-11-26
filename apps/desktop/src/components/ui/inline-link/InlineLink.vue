<template>
    <!-- Whitespace beside the joiner would let the icon separate from the title. -->
    <!-- prettier-ignore -->
    <span class="inline-link" data-slot="inline-link"><span class="inline-link__icon" aria-hidden="true"><slot name="icon" /></span>&#8288;<slot /></span>
</template>

<style scoped>
    .inline-link {
        display: inline;
    }

    .inline-link__icon {
        display: inline-block;
        margin-inline-end: 0.3em;
        overflow: hidden;
        vertical-align: -0.1em;
        line-height: 0;
        pointer-events: none;
    }

    /* Keep the renderer's sanitized anchor and formatted children intact. */
    .inline-link :deep(a) {
        display: inline;
        padding: 0;
        border: 0;
        border-radius: 0;
        background: transparent;
        color: var(--color-link);
        font: inherit;
        line-height: inherit;
        white-space: normal;
        overflow-wrap: anywhere;
        text-decoration: underline;
        text-decoration-color: transparent;
        text-decoration-thickness: 1px;
        text-underline-offset: 0.16em;
        box-shadow: none;
        transition:
            color var(--duration-quick) var(--ease-smooth-out),
            text-decoration-color var(--duration-quick) var(--ease-smooth-out);
    }

    .inline-link :deep(a)::after {
        display: none;
    }

    .inline-link :deep(a:hover) {
        color: var(--color-link-hover);
        text-decoration-color: var(--color-link-underline);
    }

    .inline-link :deep(a:focus-visible) {
        color: var(--color-link-hover);
        text-decoration-color: currentColor;
    }
</style>
