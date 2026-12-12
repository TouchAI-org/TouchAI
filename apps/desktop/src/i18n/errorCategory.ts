// Copyright (c) 2026. 千诚. Licensed under GPL v3

import {
    classifyErrorCategory,
    USER_ERROR_CATEGORY_MESSAGE_KEYS,
    type UserErrorCategory,
    type UserErrorPresentation,
} from '@/utils/errorCategory';

import { t } from './index';

/**
 * Presentation bridge between the neutral error classifier and localized copy.
 *
 * `utils/` is a neutral layer and must stay free of presentation concerns, so the
 * translated message is resolved here, where i18n belongs. Technical details never
 * reach this function's output: only the six user-facing category messages do
 * (DESIGN.md § 4.2).
 */
export function mapErrorToUserCategory(
    error: unknown,
    overrides?: Partial<Record<UserErrorCategory, string>>
): UserErrorPresentation {
    const category = classifyErrorCategory(error);
    const custom = overrides?.[category]?.trim();
    return {
        category,
        message: custom || t(USER_ERROR_CATEGORY_MESSAGE_KEYS[category]),
    };
}
