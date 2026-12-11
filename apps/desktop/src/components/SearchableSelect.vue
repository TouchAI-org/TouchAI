<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script
    setup
    lang="ts"
    generic="
        T extends {
            value: string | number;
            label: string;
            description?: string;
            searchText?: string;
        }
    "
>
    import AppIcon from '@components/AppIcon.vue';
    import EmptyState from '@components/EmptyState.vue';
    import { useScrollFade } from '@composables/useScrollFade';
    import { computed, nextTick, onUnmounted, ref, watch } from 'vue';

    import { type MessageKey, t, tt } from '@/i18n';

    interface Props {
        modelValue: T['value'] | null;
        options: T[];
        placeholder?: string;
        placeholderKey?: MessageKey;
        searchPlaceholder?: string;
        searchPlaceholderKey?: MessageKey;
        emptyText?: string;
        emptyTextKey?: MessageKey;
        disabled?: boolean;
        protectOptionText?: boolean;
    }

    interface Emits {
        (e: 'update:modelValue', value: T['value']): void;
    }

    defineSlots<{
        selected?(props: { option: T | null }): unknown;
        option?(props: { option: T; highlighted: boolean; selected: boolean }): unknown;
    }>();

    const props = withDefaults(defineProps<Props>(), {
        placeholder: '',
        searchPlaceholder: '',
        emptyText: '',
        disabled: false,
        protectOptionText: false,
    });

    const emit = defineEmits<Emits>();

    const isOpen = ref(false);
    const searchQuery = ref('');
    const highlightedIndex = ref(0);
    const rootRef = ref<HTMLElement | null>(null);
    const searchInputRef = ref<HTMLInputElement | null>(null);
    const itemRefs = ref<HTMLElement[]>([]);
    const listRef = ref<HTMLElement | null>(null);
    const { scrollFadeStyle } = useScrollFade(listRef);

    const selectedOption = computed(() => {
        return props.options.find((option) => option.value === props.modelValue) ?? null;
    });

    const resolvedPlaceholder = computed(() => {
        if (props.placeholderKey) {
            return t(props.placeholderKey);
        }
        return props.placeholder ? tt(props.placeholder) : t('common.selectPlaceholder');
    });

    const resolvedSearchPlaceholder = computed(() => {
        if (props.searchPlaceholderKey) {
            return t(props.searchPlaceholderKey);
        }
        return props.searchPlaceholder
            ? tt(props.searchPlaceholder)
            : t('common.searchPlaceholder');
    });

    const resolvedEmptyText = computed(() => {
        if (props.emptyTextKey) {
            return t(props.emptyTextKey);
        }
        return props.emptyText ? tt(props.emptyText) : t('common.emptyOptions');
    });

    /**
     * 过滤逻辑采用“包含优先 + 子序列兜底”，
     * 同时支持完整词，以及服务商名、模型名等关键片段搜索。
     */
    const filteredOptions = computed(() => {
        const query = searchQuery.value.trim().toLowerCase();
        if (!query) {
            return props.options;
        }

        const tokens = query.split(/\s+/).filter(Boolean);
        const scoredOptions = props.options
            .map((option) => {
                const searchableText = `${option.label} ${option.description ?? ''} ${
                    option.searchText ?? ''
                }`.toLowerCase();

                let totalScore = 0;
                for (const token of tokens) {
                    const score = scoreMatch(token, searchableText);
                    if (score < 0) {
                        return null;
                    }
                    totalScore += score;
                }

                return {
                    option,
                    score: totalScore,
                };
            })
            .filter(Boolean) as Array<{ option: T; score: number }>;

        return scoredOptions
            .sort((left, right) => right.score - left.score)
            .map((item) => item.option);
    });

    function scoreMatch(token: string, text: string): number {
        if (!token) {
            return -1;
        }

        const directMatchIndex = text.indexOf(token);
        if (directMatchIndex !== -1) {
            return 200 - directMatchIndex;
        }

        if (isSubsequence(token, text)) {
            return 100;
        }

        return -1;
    }

    function isSubsequence(needle: string, haystack: string): boolean {
        let needleIndex = 0;

        for (const character of haystack) {
            if (character === needle[needleIndex]) {
                needleIndex += 1;
                if (needleIndex >= needle.length) {
                    return true;
                }
            }
        }

        return false;
    }

    function focusSearchInput() {
        void nextTick(() => {
            searchInputRef.value?.focus();
            searchInputRef.value?.select();
        });
    }

    function openDropdown() {
        if (props.disabled || isOpen.value) {
            return;
        }

        resetSearch();
        isOpen.value = true;
        focusSearchInput();
    }

    function closeDropdown() {
        if (!isOpen.value) {
            return;
        }

        isOpen.value = false;
    }

    function resetSearch() {
        searchQuery.value = '';
        itemRefs.value = [];
    }

    function toggleDropdown() {
        if (isOpen.value) {
            closeDropdown();
            return;
        }

        openDropdown();
    }

    function selectOption(option: T) {
        if (!isOpen.value) return;
        emit('update:modelValue', option.value);
        closeDropdown();
    }

    function moveHighlight(direction: -1 | 1) {
        if (filteredOptions.value.length === 0) {
            return;
        }

        highlightedIndex.value = Math.max(
            0,
            Math.min(filteredOptions.value.length - 1, highlightedIndex.value + direction)
        );

        void nextTick(() => {
            itemRefs.value[highlightedIndex.value]?.scrollIntoView({
                block: 'nearest',
                behavior: 'auto',
            });
        });
    }

    function handleTriggerKeydown(event: KeyboardEvent) {
        if (props.disabled) {
            return;
        }

        if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openDropdown();
        }
    }

    function handleSearchKeydown(event: KeyboardEvent) {
        if (!isOpen.value) {
            return;
        }

        if (event.key === 'Escape') {
            event.preventDefault();
            closeDropdown();
            return;
        }

        if (event.key === 'ArrowDown') {
            event.preventDefault();
            moveHighlight(1);
            return;
        }

        if (event.key === 'ArrowUp') {
            event.preventDefault();
            moveHighlight(-1);
            return;
        }

        if (event.key === 'Enter') {
            event.preventDefault();
            const option = filteredOptions.value[highlightedIndex.value];
            if (option) {
                selectOption(option);
            }
        }
    }

    function handlePointerDownOutside(event: PointerEvent) {
        const target = event.target as Node | null;
        if (!target || rootRef.value?.contains(target)) {
            return;
        }

        closeDropdown();
    }

    watch(filteredOptions, (options) => {
        if (options.length === 0) {
            highlightedIndex.value = 0;
            return;
        }

        if (highlightedIndex.value >= options.length) {
            highlightedIndex.value = options.length - 1;
        }
    });

    watch(isOpen, (open) => {
        if (open) {
            highlightedIndex.value = Math.max(
                0,
                filteredOptions.value.findIndex((option) => option.value === props.modelValue)
            );
            document.addEventListener('pointerdown', handlePointerDownOutside);
            return;
        }

        document.removeEventListener('pointerdown', handlePointerDownOutside);
    });

    onUnmounted(() => {
        document.removeEventListener('pointerdown', handlePointerDownOutside);
    });
</script>

<template>
    <div ref="rootRef" class="relative">
        <button
            type="button"
            :disabled="disabled"
            class="t-dropdown-trigger hairline flex h-9 w-full cursor-pointer items-center justify-between rounded-control px-3 py-2 text-left font-serif text-sm transition-colors"
            :class="{
                'bg-surface-selected text-text-heading': isOpen && !disabled,
                'bg-surface-raised text-text-heading': !isOpen && !disabled,
                'cursor-not-allowed bg-surface-sunken text-text-tertiary': disabled,
            }"
            :aria-expanded="isOpen"
            @click="toggleDropdown"
            @keydown="handleTriggerKeydown"
        >
            <div class="min-w-0 flex-1">
                <slot name="selected" :option="selectedOption">
                    <span
                        v-if="selectedOption"
                        class="block truncate"
                        :data-no-i18n="protectOptionText ? 'true' : undefined"
                        :translate="protectOptionText ? 'no' : undefined"
                    >
                        {{ selectedOption.label }}
                    </span>
                    <span v-else class="block truncate">
                        {{ resolvedPlaceholder }}
                    </span>
                </slot>
            </div>
            <AppIcon
                name="chevron-down"
                class="t-dropdown-chevron ml-3 h-4 w-4 flex-shrink-0 text-text-tertiary"
            />
        </button>

        <Transition
            name="t-dropdown"
            @before-leave="(element) => element.setAttribute('inert', '')"
            @before-enter="(element) => element.removeAttribute('inert')"
            @after-leave="!isOpen && resetSearch()"
        >
            <div
                v-if="isOpen"
                class="t-dropdown absolute top-full left-0 z-30 mt-2 w-full rounded-panel bg-popover p-1.5 font-serif shadow-popover"
                data-side="bottom"
            >
                <div class="hairline-b mb-1.5 pb-1.5">
                    <div class="relative">
                        <AppIcon
                            name="search"
                            class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-text-tertiary"
                        />
                        <input
                            ref="searchInputRef"
                            v-model="searchQuery"
                            type="text"
                            class="hairline h-9 w-full rounded-control bg-surface-sunken pr-3 pl-9 font-serif text-sm text-text-heading transition-colors"
                            :placeholder="resolvedSearchPlaceholder"
                            @keydown="handleSearchKeydown"
                        />
                    </div>
                </div>

                <div
                    ref="listRef"
                    class="max-h-64 overflow-y-auto"
                    data-scrollbar="hidden"
                    data-dropdown-list
                    data-scroll-fade
                    :style="scrollFadeStyle"
                >
                    <button
                        v-for="(option, index) in filteredOptions"
                        :key="`${option.value}:${index}`"
                        :ref="
                            (element) => {
                                if (element) {
                                    itemRefs[index] = element as HTMLElement;
                                }
                            }
                        "
                        type="button"
                        class="t-dropdown-option flex w-full flex-col rounded-control px-3 py-2 text-left"
                        :aria-selected="option.value === modelValue"
                        :class="[
                            index === highlightedIndex
                                ? 'bg-surface-hover text-text-primary'
                                : option.value === modelValue
                                  ? 'bg-row-selected text-text-primary'
                                  : 'text-text-heading hover:bg-surface-hover',
                        ]"
                        @mouseenter="highlightedIndex = index"
                        @mousedown.prevent
                        @click="selectOption(option)"
                    >
                        <slot
                            name="option"
                            :option="option"
                            :highlighted="index === highlightedIndex"
                            :selected="option.value === modelValue"
                        >
                            <span
                                class="truncate text-sm font-medium"
                                :data-no-i18n="protectOptionText ? 'true' : undefined"
                                :translate="protectOptionText ? 'no' : undefined"
                            >
                                {{ option.label }}
                            </span>
                            <span
                                v-if="option.description"
                                class="mt-0.5 line-clamp-3 text-xs text-text-tertiary"
                                :data-no-i18n="protectOptionText ? 'true' : undefined"
                                :translate="protectOptionText ? 'no' : undefined"
                            >
                                {{ option.description }}
                            </span>
                        </slot>
                    </button>

                    <div v-if="filteredOptions.length === 0" class="px-3">
                        <EmptyState :title="resolvedEmptyText" size="compact" />
                    </div>
                </div>
            </div>
        </Transition>
    </div>
</template>
