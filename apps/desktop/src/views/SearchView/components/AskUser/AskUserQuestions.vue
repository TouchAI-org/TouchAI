<!--
  Ported from https://www.fluidfunctionalism.com/r/ask-user-questions.json
  Upstream: registry/default/ask-user-questions.tsx
  Adaptations:
    - React -> Vue 3 SFC (Composition API)
    - framer-motion -> motion-v (1:1 API)
    - shadcn color tokens bridged to TouchAI primary palette via tokens.css
    - Inter variable-font weights -> Source Han Serif fixed weights
    - Removed: shape pill mode (rounded only), R/I global shortcuts
    - Icons: AppIcon system instead of lucide-react
-->

<template>
    <div class="flex w-full min-w-0 justify-center">
        <div
            ref="rootRef"
            tabindex="-1"
            class="ask-user-questions-root relative flex min-w-0 flex-col overflow-hidden font-serif"
            :style="{ maxHeight: maxHeight === undefined ? undefined : `${maxHeight}px` }"
            :class="
                floating ? 'composer-panel w-full' : 'floating-card w-4/5 max-w-composer-overlay'
            "
            @keydown="handleRootKey"
        >
            <!-- Morphing Q/A region -->
            <motion.div
                :animate="{ height: contentHeight }"
                :initial="false"
                :transition="transitions.fast"
                data-scrollbar="hidden"
                class="min-h-0 overflow-x-hidden overflow-y-auto"
            >
                <div ref="contentMeasureRef" class="ask-content-x pt-5 pb-3">
                    <div :key="qId" class="flex flex-col gap-4">
                        <div data-slot="ask-user-heading" class="flex items-start gap-3">
                            <span
                                v-if="!submitOnSelect"
                                class="inline-flex size-8 shrink-0 items-center justify-center rounded-control bg-surface-neutral-soft text-text-secondary"
                                aria-hidden="true"
                            >
                                <AppIcon name="message-circle-question" class="size-5" />
                            </span>
                            <div class="min-w-0 flex-1" :class="{ 'pt-1': !submitOnSelect }">
                                <h3
                                    :id="`${uid}-${qId}-title`"
                                    class="text-reading leading-6 font-semibold text-text-heading"
                                >
                                    {{ question?.title }}
                                </h3>
                                <p
                                    v-if="question?.subtitle"
                                    class="mt-2 text-compact leading-relaxed text-muted-foreground"
                                >
                                    {{ question.subtitle }}
                                </p>
                            </div>
                        </div>

                        <!-- Optional command preview -->
                        <CodeSurface
                            v-if="question?.commandPreview"
                            variant="inset"
                            scrollable="compact"
                            :text="question.commandPreview"
                        />

                        <!-- Options container -->
                        <div
                            ref="rowsContainerRef"
                            :role="isMulti ? 'group' : 'radiogroup'"
                            :aria-labelledby="`${uid}-${qId}-title`"
                            class="ask-rows-extend relative flex flex-col gap-2"
                            @mouseenter="handlers.onMouseEnter"
                            @mousemove="handlers.onMouseMove"
                            @mouseleave="handlers.onMouseLeave"
                        >
                            <!-- Other-row input hint (empty focused state) -->
                            <AnimatePresence>
                                <motion.div
                                    v-if="
                                        allowOther &&
                                        itemRects[otherIndex] &&
                                        focusedIndex === otherIndex &&
                                        otherText.length === 0
                                    "
                                    key="other-input"
                                    data-slot="ask-user-input-highlight"
                                    aria-hidden
                                    :class="[
                                        'pointer-events-none absolute bg-surface-sunken',
                                        shape.bg,
                                    ]"
                                    :initial="{
                                        opacity: 0,
                                        top: itemRects[otherIndex]?.top,
                                        left: itemRects[otherIndex]?.left,
                                        width: itemRects[otherIndex]?.width,
                                        height: itemRects[otherIndex]?.height,
                                    }"
                                    :animate="{
                                        opacity: 1,
                                        top: itemRects[otherIndex]?.top,
                                        left: itemRects[otherIndex]?.left,
                                        width: itemRects[otherIndex]?.width,
                                        height: itemRects[otherIndex]?.height,
                                    }"
                                    :exit="{ opacity: 0, transition: transitions.quick }"
                                    :transition="{
                                        ...transitions.quick,
                                        opacity: transitions.quick,
                                    }"
                                />
                            </AnimatePresence>

                            <!-- Single morphing hover indicator -->
                            <AnimatePresence>
                                <motion.div
                                    v-if="activeRect"
                                    :key="`hover-${sessionRef}`"
                                    data-slot="ask-user-hover-highlight"
                                    aria-hidden
                                    :class="[
                                        'pointer-events-none absolute bg-surface-sunken',
                                        shape.bg,
                                    ]"
                                    :initial="{
                                        opacity: 0,
                                        top: activeRect.top,
                                        left: activeRect.left,
                                        width: activeRect.width,
                                        height: activeRect.height,
                                    }"
                                    :animate="{
                                        opacity: 1,
                                        top: activeRect.top,
                                        left: activeRect.left,
                                        width: activeRect.width,
                                        height: activeRect.height,
                                    }"
                                    :exit="{ opacity: 0, transition: transitions.quick }"
                                    :transition="{
                                        ...transitions.quick,
                                        opacity: transitions.quick,
                                    }"
                                />
                            </AnimatePresence>

                            <!-- Option rows -->
                            <Row
                                v-for="(opt, i) in options"
                                :key="optionKey(opt, i)"
                                :index="i"
                                :register-item="registerItem"
                                :role="isMulti ? 'checkbox' : 'radio'"
                                :is-selected="selectedIds.includes(optionKey(opt, i))"
                                :tab-index="
                                    isMulti
                                        ? 0
                                        : selectedIds[0] === optionKey(opt, i) ||
                                            (!selectedIds.length && i === 0)
                                          ? 0
                                          : -1
                                "
                                :on-focus-visible="() => setActiveIndex(i)"
                                :on-blur-any="
                                    () => setActiveIndex((prev) => (prev === i ? null : prev))
                                "
                                :on-click="
                                    () =>
                                        isMulti
                                            ? handleMultiToggle(optionKey(opt, i))
                                            : handleSingleSelect(optionKey(opt, i))
                                "
                                :on-key-down="(e: KeyboardEvent) => handleOptionKey(e, opt, i)"
                                :aria-checked="selectedIds.includes(optionKey(opt, i))"
                                :chip-content="optionLabel(i)"
                                :body-layout="question?.layout === 'stacked' ? 'stacked' : 'inline'"
                            >
                                <template v-if="question?.layout === 'stacked'">
                                    <span
                                        data-slot="ask-user-option-title"
                                        class="text-foreground transition-colors duration-(--duration-quick)"
                                        :style="{ fontWeight: fontWeights.medium }"
                                    >
                                        {{ opt.title }}
                                    </span>
                                    <span
                                        v-if="opt.description"
                                        data-slot="ask-user-option-description"
                                        class="text-compact leading-snug break-words whitespace-normal text-text-tertiary"
                                    >
                                        {{ opt.description }}
                                    </span>
                                </template>
                                <template v-else>
                                    <span>
                                        <span
                                            class="text-foreground transition-colors duration-(--duration-quick)"
                                            :style="{ fontWeight: fontWeights.medium }"
                                        >
                                            {{ opt.title }}
                                        </span>
                                        <template v-if="opt.description">
                                            {{ ' ' }}
                                            <span class="text-muted-foreground">
                                                {{ opt.description }}
                                            </span>
                                        </template>
                                    </span>
                                </template>
                            </Row>

                            <!-- Other row -->
                            <Row
                                v-if="allowOther"
                                :index="otherIndex"
                                :register-item="registerItem"
                                :role="null"
                                :is-selected="otherText.trim().length > 0"
                                :tab-index="-1"
                                :on-focus-visible="() => (focusedIndex = otherIndex)"
                                :on-blur-any="
                                    () => {
                                        if (focusedIndex === otherIndex) focusedIndex = null;
                                    }
                                "
                                :on-click="() => otherInputRef?.focus()"
                                :aria-label="
                                    question?.otherPlaceholder ??
                                    t('askUser.questions.otherPlaceholder')
                                "
                                :chip-content="optionLabel(otherIndex)"
                                :body-layout="question?.layout === 'stacked' ? 'stacked' : 'inline'"
                                :show-arrow="
                                    !isMulti &&
                                    (focusedIndex === otherIndex || activeIndex === otherIndex) &&
                                    otherText.trim().length > 0
                                "
                                :on-arrow-click="
                                    !isMulti && otherText.trim().length > 0
                                        ? handleOtherSubmit
                                        : undefined
                                "
                            >
                                <span class="inline-grid w-full">
                                    <input
                                        ref="otherInputRef"
                                        type="text"
                                        :value="otherText"
                                        :placeholder="
                                            question?.otherPlaceholder ??
                                            t('askUser.questions.otherPlaceholder')
                                        "
                                        :aria-label="
                                            question?.otherPlaceholder ??
                                            t('askUser.questions.otherPlaceholder')
                                        "
                                        class="col-start-1 row-start-1 w-full bg-transparent text-compact leading-6 text-foreground outline-none placeholder:text-muted-foreground"
                                        :style="{ fontWeight: fontWeights.medium }"
                                        @input="
                                            (e) =>
                                                handleOtherChange(
                                                    (e.target as HTMLInputElement).value
                                                )
                                        "
                                        @focus="focusedIndex = otherIndex"
                                        @blur="
                                            () => {
                                                if (focusedIndex === otherIndex)
                                                    focusedIndex = null;
                                            }
                                        "
                                        @keydown="
                                            (e) => {
                                                if (
                                                    e.key === 'Enter' &&
                                                    !isMulti &&
                                                    !e.ctrlKey &&
                                                    !e.metaKey &&
                                                    !e.isComposing &&
                                                    !e.repeat
                                                ) {
                                                    e.preventDefault();
                                                    handleOtherSubmit();
                                                }
                                            }
                                        "
                                        @click.stop
                                    />
                                </span>
                            </Row>
                        </div>
                    </div>
                </div>
            </motion.div>

            <!-- Footer -->
            <div
                v-if="showFooter"
                data-slot="ask-user-footer"
                class="ask-content-x shrink-0 pt-3 pb-5"
            >
                <div class="flex items-center justify-between gap-2">
                    <div
                        class="flex shrink-0 items-center gap-1 text-compact font-medium text-text-tertiary tabular-nums"
                    >
                        <template v-if="total > 1">
                            <Button
                                variant="chrome"
                                size="icon-sm"
                                aria-keyshortcuts="ArrowLeft"
                                :disabled="!showBack"
                                @click="browseQuestion(safeIndex - 1)"
                            >
                                <AppIcon name="arrow-left" class="size-3.5" aria-hidden="true" />
                                <span class="sr-only">{{ t('askUser.questions.back') }}</span>
                            </Button>
                            <span>{{ safeIndex + 1 }} / {{ total }}</span>
                            <Button
                                variant="chrome"
                                size="icon-sm"
                                aria-keyshortcuts="ArrowRight"
                                :disabled="safeIndex >= total - 1"
                                :aria-label="t('askUser.questions.next')"
                                @click="browseQuestion(safeIndex + 1)"
                            >
                                <AppIcon name="arrow-right" class="size-3.5" aria-hidden="true" />
                            </Button>
                        </template>
                    </div>

                    <!-- Right: Skip + Continue buttons -->
                    <div class="relative flex items-center gap-2">
                        <AnimatePresence :initial="false">
                            <motion.div
                                v-if="showSkip"
                                key="skip"
                                layout="position"
                                :initial="{ opacity: 0, scale: 0.98 }"
                                :animate="{ opacity: 1, scale: 1 }"
                                :exit="{ opacity: 0, scale: 0.98 }"
                                :transition="{ ...transitions.quick, opacity: transitions.quick }"
                            >
                                <Button
                                    variant="soft"
                                    size="pill"
                                    class="text-compact"
                                    aria-keyshortcuts="Escape"
                                    @click="handleSkip"
                                >
                                    {{ props.skipLabel || t('askUser.questions.skip') }}
                                    <kbd class="font-serif text-xs font-normal" aria-hidden="true">
                                        Esc
                                    </kbd>
                                </Button>
                            </motion.div>

                            <motion.div
                                v-if="!submitOnSelect || isMulti"
                                key="continue"
                                layout="position"
                                :initial="{ opacity: 0, scale: 0.98 }"
                                :animate="{ opacity: 1, scale: 1 }"
                                :exit="{ opacity: 0, scale: 0.98 }"
                                :transition="{ ...transitions.quick, opacity: transitions.quick }"
                            >
                                <Button
                                    variant="primary"
                                    size="pill"
                                    class="text-compact"
                                    data-slot="ask-user-continue"
                                    aria-keyshortcuts="Enter"
                                    :disabled="!hasAnswer"
                                    @click="handleContinue"
                                >
                                    {{
                                        question?.nextLabel ??
                                        (safeIndex >= total - 1
                                            ? t('askUser.questions.finish')
                                            : t('askUser.questions.continue'))
                                    }}
                                    <AppIcon name="enter" class="size-3.5" aria-hidden="true" />
                                </Button>
                            </motion.div>
                        </AnimatePresence>
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { useMotion } from '@composables/useMotion';
    import { AnimatePresence, motion } from 'motion-v';
    import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue';

    import { Button } from '@/components/ui/button';
    import { CodeSurface } from '@/components/ui/code-surface';
    import { t } from '@/i18n';

    import { useProximityHover } from './composables/useProximityHover';
    import { fontWeights } from './lib/fontWeights';
    import { shape } from './lib/shape';
    const { transitions } = useMotion();
    import Row from './parts/Row.vue';

    // -- Types --

    export interface AskUserOption {
        id?: string;
        title: string;
        description?: string;
        disabled?: boolean;
    }

    export interface AskUserQuestion {
        id?: string;
        title: string;
        subtitle?: string;
        commandPreview?: string;
        options: AskUserOption[];
        multiSelect?: boolean;
        allowOther?: boolean;
        otherPlaceholder?: string;
        skippable?: boolean;
        nextLabel?: string;
        layout?: 'inline' | 'stacked';
    }

    export interface AskUserAnswer {
        questionId: string;
        selectedIds: string[];
        otherText?: string;
        skipped?: boolean;
    }

    // -- Props & Emits --

    interface Props {
        questions: AskUserQuestion[];
        currentIndex?: number;
        defaultCurrentIndex?: number;
        answers?: Record<string, AskUserAnswer>;
        defaultAnswers?: Record<string, AskUserAnswer>;
        skipLabel?: string;
        /** Rendered as a floating card above the composer, which stays visible. */
        floating?: boolean;
        maxHeight?: number;
        /** Confirmation prompts remain direct actions; questions wait for Continue. */
        submitOnSelect?: boolean;
    }

    const props = withDefaults(defineProps<Props>(), {
        defaultCurrentIndex: 0,
        skipLabel: undefined,
        floating: false,
        maxHeight: undefined,
        submitOnSelect: false,
    });

    const emit = defineEmits<{
        'update:currentIndex': [index: number];
        'update:answers': [answers: Record<string, AskUserAnswer>];
        complete: [answers: Record<string, AskUserAnswer>];
        skip: [questionId: string, currentIndex: number];
        cancel: [];
    }>();

    // -- Controlled / uncontrolled index --

    const internalIndex = ref(props.defaultCurrentIndex);
    const isIndexControlled = computed(() => props.currentIndex !== undefined);
    const index = computed(() =>
        isIndexControlled.value ? (props.currentIndex as number) : internalIndex.value
    );
    function setIndex(next: number): void {
        if (!isIndexControlled.value) internalIndex.value = next;
        emit('update:currentIndex', next);
    }

    // -- Controlled / uncontrolled answers --

    const internalAnswers = ref<Record<string, AskUserAnswer>>(props.defaultAnswers ?? {});
    const isAnswersControlled = computed(() => props.answers !== undefined);
    const answers = computed(() =>
        isAnswersControlled.value
            ? (props.answers as Record<string, AskUserAnswer>)
            : internalAnswers.value
    );

    function writeAnswers(
        updater: (prev: Record<string, AskUserAnswer>) => Record<string, AskUserAnswer>
    ): Record<string, AskUserAnswer> {
        const next = updater(answers.value);
        if (!isAnswersControlled.value) internalAnswers.value = next;
        emit('update:answers', next);
        return next;
    }

    // -- Derived state --

    const uid = useId();
    const total = computed(() => props.questions.length);
    const safeIndex = computed(() =>
        Math.max(0, Math.min(index.value, Math.max(0, total.value - 1)))
    );
    const question = computed(() => props.questions[safeIndex.value]);
    const questionKey = (q: AskUserQuestion, i: number) => q.id ?? `q-${i}`;
    const qId = computed(() =>
        question.value ? questionKey(question.value, safeIndex.value) : ''
    );
    const currentAnswer = computed(() => answers.value[qId.value]);

    const isMulti = computed(() => !!question.value?.multiSelect);
    const isSkippable = computed(() => question.value?.skippable !== false);
    const allowOther = computed(() => !!question.value?.allowOther);
    const selectedIds = computed(() => currentAnswer.value?.selectedIds ?? []);
    const otherText = computed(() => currentAnswer.value?.otherText ?? '');
    function hasAnswerContent(answer?: AskUserAnswer): boolean {
        return Boolean(answer?.selectedIds.length || answer?.otherText?.trim());
    }
    const hasAnswer = computed(() => hasAnswerContent(currentAnswer.value));

    const options = computed(() => question.value?.options ?? []);
    const otherIndex = computed(() => (allowOther.value ? options.value.length : -1));
    const rowCount = computed(() => options.value.length + (allowOther.value ? 1 : 0));

    function optionKey(o: AskUserOption, i: number): string {
        return o.id ?? `o-${i}`;
    }

    function optionLabel(index: number): string {
        return index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
    }

    // -- Refs & proximity hover --

    const rootRef = ref<HTMLDivElement | null>(null);
    const rowsContainerRef = ref<HTMLDivElement | null>(null);
    const otherInputRef = ref<HTMLInputElement | null>(null);
    const contentMeasureRef = ref<HTMLDivElement | null>(null);

    const {
        activeIndex,
        setActiveIndex,
        itemRects,
        sessionRef,
        handlers,
        registerItem,
        measureItems,
    } = useProximityHover(rowsContainerRef);

    // Remeasure on row count change or question change
    watch([qId, rowCount], () => {
        nextTick(() => measureItems());
    });

    // -- Animated height --

    const contentHeight = ref<number | 'auto'>('auto');
    let resizeObserver: ResizeObserver | null = null;

    onMounted(() => {
        const el = contentMeasureRef.value;
        if (!el) return;
        const update = () => {
            contentHeight.value = el.offsetHeight;
        };
        update();
        resizeObserver = new ResizeObserver(update);
        resizeObserver.observe(el);
    });
    onUnmounted(() => {
        resizeObserver?.disconnect();
    });

    // -- Focus state --

    const focusedIndex = ref<number | null>(null);
    const restoreFocusRef = ref(false);

    // Reset transient state when question changes
    watch(safeIndex, () => {
        setActiveIndex(null);
        focusedIndex.value = null;
    });

    // Restore focus after question change
    watch(safeIndex, () => {
        if (!restoreFocusRef.value) return;
        restoreFocusRef.value = false;
        nextTick(() => {
            const firstRow = rowsContainerRef.value?.querySelector(
                '[data-proximity-index="0"]'
            ) as HTMLElement | null;
            firstRow?.focus({ preventScroll: true });
        });
    });

    function markFocusRestore(): void {
        if (rowsContainerRef.value?.contains(document.activeElement)) {
            restoreFocusRef.value = true;
        }
    }

    // -- Answer actions --

    function handleOptionKey(event: KeyboardEvent, option: AskUserOption, index: number): void {
        if (
            ![' ', 'Enter'].includes(event.key) ||
            event.metaKey ||
            event.ctrlKey ||
            event.altKey ||
            event.isComposing ||
            event.defaultPrevented
        )
            return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat || option.disabled) return;
        const id = optionKey(option, index);
        if (event.key === 'Enter' && !props.submitOnSelect && selectedIds.value.includes(id)) {
            handleContinue();
        } else if (isMulti.value) {
            handleMultiToggle(id);
        } else {
            handleSingleSelect(id);
        }
    }

    function goNext(snapshot: Record<string, AskUserAnswer>): void {
        if (safeIndex.value < total.value - 1) {
            browseQuestion(safeIndex.value + 1);
            return;
        }
        const required = props.questions.findIndex(
            (q, i) => q.skippable === false && !hasAnswerContent(snapshot[questionKey(q, i)])
        );
        if (required >= 0) browseQuestion(required);
        else emit('complete', snapshot);
    }

    function handleSingleSelect(optId: string): void {
        if (!question.value) return;
        const optIndex = options.value.findIndex((o, i) => optionKey(o, i) === optId);
        if (optIndex >= 0 && options.value[optIndex]?.disabled) return;
        const snapshot = writeAnswers((prev) => ({
            ...prev,
            [qId.value]: {
                questionId: qId.value,
                selectedIds: [optId],
                otherText: undefined,
                skipped: false,
            },
        }));
        if (props.submitOnSelect) goNext(snapshot);
    }

    function handleMultiToggle(optId: string): void {
        if (!question.value) return;
        const optIndex = options.value.findIndex((o, i) => optionKey(o, i) === optId);
        if (optIndex >= 0 && options.value[optIndex]?.disabled) return;
        writeAnswers((prev) => {
            const existing = prev[qId.value];
            const set = new Set(existing?.selectedIds ?? []);
            if (set.has(optId)) set.delete(optId);
            else set.add(optId);
            return {
                ...prev,
                [qId.value]: {
                    questionId: qId.value,
                    selectedIds: Array.from(set),
                    otherText: existing?.otherText,
                    skipped: false,
                },
            };
        });
    }

    function handleOtherChange(text: string): void {
        if (!question.value) return;
        writeAnswers((prev) => ({
            ...prev,
            [qId.value]: {
                questionId: qId.value,
                selectedIds:
                    !isMulti.value && text.trim() ? [] : (prev[qId.value]?.selectedIds ?? []),
                otherText: text,
                skipped: false,
            },
        }));
    }

    function handleOtherSubmit(): void {
        if (!question.value) return;
        const text = (answers.value[qId.value]?.otherText ?? '').trim();
        if (!text) return;
        handleContinue();
    }

    function handleSkip(): void {
        if (!question.value) return;
        const snapshot = writeAnswers((prev) => ({
            ...prev,
            [qId.value]: {
                questionId: qId.value,
                selectedIds: prev[qId.value]?.selectedIds ?? [],
                otherText: prev[qId.value]?.otherText,
                skipped: true,
            },
        }));
        emit('skip', qId.value, safeIndex.value);
        goNext(snapshot);
    }

    function handleContinue(): void {
        if (!question.value || !hasAnswer.value) return;
        const snapshot = writeAnswers((prev) => ({
            ...prev,
            [qId.value]: {
                questionId: qId.value,
                selectedIds: prev[qId.value]?.selectedIds ?? [],
                otherText: otherText.value.trim() || undefined,
                skipped: false,
            },
        }));
        goNext(snapshot);
    }

    function browseQuestion(next: number): void {
        if (next < 0 || next >= total.value || next === safeIndex.value) return;
        markFocusRestore();
        setIndex(next);
    }

    // Displayed letter shortcuts also retain the existing numeric aliases.

    function handleOptionShortcut(e: KeyboardEvent): void {
        if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.repeat || e.defaultPrevented)
            return;
        if (!question.value) return;
        const target = e.target;
        if (!(target instanceof HTMLElement)) return;
        const tag = target.tagName;
        if (
            tag === 'INPUT' ||
            tag === 'TEXTAREA' ||
            target.isContentEditable ||
            target.closest('[contenteditable="true"]')
        )
            return;
        const code = e.key;
        const idx = /^[a-z]$/i.test(code)
            ? code.toUpperCase().charCodeAt(0) - 65
            : /^[1-9]$/.test(code)
              ? Number(code) - 1
              : -1;
        if (idx >= 0 && idx < options.value.length) {
            e.preventDefault();
            const opt = options.value[idx];
            if (!opt) return;
            const oid = optionKey(opt, idx);
            if (isMulti.value) handleMultiToggle(oid);
            else handleSingleSelect(oid);
        } else if (idx === options.value.length && allowOther.value) {
            e.preventDefault();
            otherInputRef.value?.focus();
        }
    }

    function handleWindowKey(e: KeyboardEvent): void {
        if (
            e.defaultPrevented ||
            e.isComposing ||
            e.keyCode === 229 ||
            e.altKey ||
            e.ctrlKey ||
            e.metaKey
        )
            return;

        const target = e.target instanceof HTMLElement ? e.target : null;
        if (target?.closest('[data-local-keyboard]')) return;
        const belongsToPanel = Boolean(target && rootRef.value?.contains(target));
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (e.repeat) return;
            if (isSkippable.value && !props.submitOnSelect) handleSkip();
            else emit('cancel');
            return;
        }

        if (e.key === 'Enter') {
            if (
                belongsToPanel &&
                target?.closest(
                    'button, input, textarea, select, a[href], [contenteditable="true"], [role="radio"], [role="checkbox"]'
                )
            )
                return;
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) handleContinue();
            return;
        }

        handleOptionShortcut(e);
        if (!e.defaultPrevented) handleNavKey(e);
    }

    onMounted(() => {
        window.addEventListener('keydown', handleWindowKey, true);
    });
    onUnmounted(() => {
        window.removeEventListener('keydown', handleWindowKey, true);
    });

    // -- Keyboard navigation (arrow keys, Home/End) --

    function focusRow(idx: number): void {
        const el = rowsContainerRef.value?.querySelector(
            `[data-proximity-index="${idx}"]`
        ) as HTMLElement | null;
        el?.focus();
    }

    function moveActive(next: number): void {
        setActiveIndex(next);
        if (allowOther.value && next === otherIndex.value) {
            otherInputRef.value?.focus();
        } else {
            focusRow(next);
        }
    }

    function handleNavKey(e: KeyboardEvent): void {
        const vertical = e.key === 'ArrowDown' || e.key === 'ArrowUp';
        const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
        if (e.shiftKey || (!vertical && !horizontal && e.key !== 'Home' && e.key !== 'End')) return;

        const target =
            e.target instanceof HTMLElement && e.target !== document.body
                ? e.target
                : document.activeElement;
        const field = target?.closest('input, textarea, select, [contenteditable="true"]');
        if (field) {
            if (field === otherInputRef.value) {
                if (!vertical && (!horizontal || otherText.value.length > 0)) return;
            } else if (
                !field.matches('[data-composer-empty="true"]') ||
                (!vertical && !horizontal)
            ) {
                return;
            }
        }

        if (horizontal) {
            if (total.value < 2) return;
            e.preventDefault();
            e.stopPropagation();
            browseQuestion(safeIndex.value + (e.key === 'ArrowRight' ? 1 : -1));
            return;
        }

        if (rowCount.value === 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (!vertical) {
            moveActive(e.key === 'Home' ? 0 : rowCount.value - 1);
            return;
        }
        const row = target?.closest<HTMLElement>('[data-proximity-index]');
        const step = e.key === 'ArrowDown' ? 1 : -1;
        const base =
            row && rowsContainerRef.value?.contains(row)
                ? Number(row.dataset.proximityIndex)
                : step > 0
                  ? -1
                  : 0;
        moveActive((base + step + rowCount.value) % rowCount.value);
    }

    // -- Enter confirms; Escape follows the visible Skip action --

    function handleRootKey(e: KeyboardEvent): void {
        if (e.key === 'Escape') {
            if (e.isComposing || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.repeat) return;
            if (isSkippable.value && !props.submitOnSelect) handleSkip();
            else emit('cancel');
            return;
        }
        if (e.key !== 'Enter') return;
        if (e.defaultPrevented || e.isComposing || e.altKey) return;
        if (e.repeat) {
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        // Keep native button activation and free-text submission in their own controls.
        const target = e.target as HTMLElement | null;
        if (
            !e.metaKey &&
            !e.ctrlKey &&
            target?.closest('button, input, textarea, [contenteditable="true"]')
        )
            return;
        e.preventDefault();
        e.stopPropagation();
        handleContinue();
    }

    // Selected options use their key badge rather than a second row fill.

    const selectedIndices = computed(() => {
        const set = new Set<number>();
        options.value.forEach((opt, i) => {
            if (selectedIds.value.includes(optionKey(opt, i))) set.add(i);
        });
        if (allowOther.value && otherText.value.trim().length > 0) set.add(otherIndex.value);
        return set;
    });

    // -- Layout computations --

    const activeRect = computed(() =>
        activeIndex.value !== null && !selectedIndices.value.has(activeIndex.value)
            ? itemRects.value[activeIndex.value]
            : null
    );

    const showBack = computed(() => total.value > 1 && safeIndex.value > 0);
    const showSkip = computed(() => isSkippable.value);
    const showFooter = computed(
        () => !props.submitOnSelect || showBack.value || showSkip.value || isMulti.value
    );

    defineExpose({ rootRef });
</script>
