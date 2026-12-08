import type { AiToolDefinition } from '../../contracts/events';

export const BROWSER_TOOL_ID = 'browser';

export const BROWSER_SESSION_OPERATIONS = ['status', 'start', 'stop', 'connect_existing'] as const;

export const BROWSER_OBSERVE_OPERATIONS = ['current', 'tabs', 'screenshot', 'dom'] as const;

export const BROWSER_ACT_OPERATIONS = [
    'navigate',
    'click',
    'type',
    'fill',
    'fill_form',
    'press_key',
    'scroll',
    'wait',
    'back',
    'forward',
    'reload',
] as const;

export const BROWSER_OPERATIONS = [
    ...BROWSER_SESSION_OPERATIONS,
    ...BROWSER_OBSERVE_OPERATIONS,
    ...BROWSER_ACT_OPERATIONS,
] as const;

const TAB_ID_PROPERTY = {
    type: 'string',
    description: 'Optional browser tab id. Defaults to the selected tab.',
};

const REF_PROPERTY = {
    type: 'string',
    description: 'Stable element ref returned by browser operation=dom.',
};

const DESCRIPTION_PROPERTY = {
    type: 'string',
    description:
        'Required short semantic description for approval UI and history, except status, tabs, and current where TouchAI uses fixed descriptions.',
};

export const BROWSER_TOOL_DESCRIPTION = [
    'Control the browser through one consolidated tool.',
    'Use operation=status/start/stop/connect_existing for sessions, current/tabs/screenshot/dom for observation, and navigate/click/type/fill/fill_form/press_key/scroll/wait/back/forward/reload for actions.',
    'Prefer web_search for discovery and web_fetch for reading public URLs; use browser when pages need rendering, interaction, login state, screenshots, or fetch/search is blocked.',
    'Action, navigation, screenshot, dom, start, stop, and connect_existing calls require a short semantic description for approval UI and history; status, tabs, and current use fixed descriptions.',
].join(' ');

export const BROWSER_TOOL_INPUT_SCHEMA: AiToolDefinition['input_schema'] = {
    type: 'object',
    properties: {
        operation: {
            type: 'string',
            enum: [...BROWSER_OPERATIONS],
            description: 'Browser operation to perform.',
        },
        startupUrl: {
            type: 'string',
            description: 'Optional startup URL for the managed browser start operation.',
        },
        tabId: TAB_ID_PROPERTY,
        includeConsole: {
            type: 'boolean',
            description: 'Include a compact recent console summary for current, tabs, or dom.',
        },
        includeNetwork: {
            type: 'boolean',
            description: 'Include a compact recent failed/error network summary.',
        },
        ref: REF_PROPERTY,
        navigationToken: {
            type: 'string',
            description:
                'Navigation token returned with observed refs. Required when acting on refs.',
        },
        url: {
            type: 'string',
            description: 'URL for navigate operation.',
        },
        text: {
            type: 'string',
            description: 'Text for type operation.',
        },
        value: {
            type: 'string',
            description: 'Value for fill operation.',
        },
        fields: {
            type: 'array',
            description: 'Fields for fill_form operation.',
            items: {
                type: 'object',
                properties: {
                    ref: REF_PROPERTY,
                    navigationToken: {
                        type: 'string',
                        description: 'Navigation token returned with the field ref.',
                    },
                    value: {
                        type: 'string',
                        description: 'Value to fill into the field.',
                    },
                },
                required: ['ref', 'navigationToken', 'value'],
                additionalProperties: false,
            },
        },
        key: {
            type: 'string',
            description: 'Keyboard key for press_key operation.',
        },
        deltaX: { type: 'number' },
        deltaY: { type: 'number' },
        timeoutMs: {
            type: 'integer',
            minimum: 100,
            maximum: 120000,
            description: 'Timeout for wait operation.',
        },
        description: DESCRIPTION_PROPERTY,
    },
    required: ['operation'],
    additionalProperties: false,
};
