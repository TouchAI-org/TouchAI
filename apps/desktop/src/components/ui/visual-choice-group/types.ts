// Copyright (c) 2026. 千诚. Licensed under GPL v3

export interface VisualChoiceOption<V extends string = string> {
    value: V;
    label: string;
    image?: string;
    testId?: string;
    disabled?: boolean;
}
