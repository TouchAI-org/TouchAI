<template>
    <!-- Whitespace beside the joiner would let the icon separate from the title. -->
    <!-- prettier-ignore -->
    <span class="inline-link" data-slot="inline-link"><span class="inline-link__icon" aria-hidden="true"><span class="inline-link__glyph"><slot name="icon" /></span></span>&#8288;<slot /></span>
</template>

<style scoped>
    .inline-link {
        --inline-link-color: var(--color-link);
        display: inline;
        background-image: linear-gradient(var(--color-link-underline), var(--color-link-underline));
        background-repeat: no-repeat;
        background-position: left calc(100% - 0.12em);
        background-size: 100% 0;
        -webkit-box-decoration-break: clone;
        box-decoration-break: clone;
        transition: background-size var(--duration-quick) var(--ease-smooth-out);
    }

    .inline-link__icon {
        display: inline-block;
        padding-inline-end: 0.3em;
        vertical-align: middle;
        line-height: 0;
        pointer-events: none;
    }

    .inline-link__glyph {
        display: flex;
        transform: translateY(calc(var(--spacing) * -0.5));
    }

    /* Outrank markstream's scoped .link-node:hover so only the shared stroke is painted. */
    .inline-link :deep(a:any-link) {
        display: inline;
        padding: 0;
        border: 0;
        border-radius: 0;
        background: transparent;
        color: var(--inline-link-color);
        cursor: pointer;
        font: inherit;
        line-height: inherit;
        white-space: normal;
        overflow-wrap: anywhere;
        text-decoration: none;
        box-shadow: none;
        transition: color var(--duration-quick) var(--ease-smooth-out);
    }

    .inline-link:is(:hover, :has(:focus-visible), :has([data-state='open'])) {
        --inline-link-color: var(--color-link-hover);
        background-size: 100% 1px;
    }
</style>
