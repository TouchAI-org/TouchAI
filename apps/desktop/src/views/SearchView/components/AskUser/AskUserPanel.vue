<!--
  AskUserPanel - top-level shell for the unified "ask user" UI.
  The composer anchors this shell over the conversation, like its result pickers.
  Approvals use explicit actions; questions and confirmations retain their choice flow.
-->

<template>
    <AnimatePresence>
        <motion.div
            v-if="current && (current.kind === 'approval' || mappedQuestions.length > 0)"
            :key="current.id"
            data-testid="ask-user-panel"
            class="ask-user-panel w-full"
            :class="floating ? 'overflow-hidden' : 'flex-shrink-0'"
            :initial="{ height: 0, opacity: 0 }"
            :animate="{ height: 'auto', opacity: 1 }"
            :exit="{ height: 0, opacity: 0, transition: transitions.quick }"
            :transition="transitions.fast"
        >
            <AskUserApproval
                v-if="current.kind === 'approval'"
                :key="current.id"
                :request="current.payload"
                :request-id="current.id"
                :created-at="current.createdAt"
                :armed="approvalArmed"
                :max-height="maxHeight"
                @decide="handleApprovalDecision"
            />
            <AskUserQuestions
                v-else
                ref="questionsBodyRef"
                :questions="mappedQuestions"
                :submit-on-select="current.kind === 'confirm'"
                :floating="floating"
                :max-height="maxHeight"
                :answers="controlledAnswers"
                @update:answers="controlledAnswers = $event"
                @complete="handleComplete"
                @skip="handleSkip"
                @cancel="handleCancel"
            />
        </motion.div>
    </AnimatePresence>
</template>

<script setup lang="ts">
    import './styles/tokens.css';

    import { useMotion } from '@composables/useMotion';
    import { AnimatePresence, motion } from 'motion-v';
    import { computed, nextTick, onUnmounted, ref, watch } from 'vue';

    import type { AskUserAnswer as StoreAnswer } from '@/app/api/tools/decisions';
    import { t } from '@/i18n';
    import {
        type AskUserApprovalRequest,
        type AskUserConfirmRequest,
        type AskUserQuestionRequest,
        useAskUserStore,
    } from '@/stores/askUser';

    import AskUserApproval from './AskUserApproval.vue';
    import type { AskUserAnswer, AskUserQuestion } from './AskUserQuestions.vue';
    import AskUserQuestions from './AskUserQuestions.vue';
    const { transitions } = useMotion();

    interface Props {
        /** Float above the composer instead of taking a row below the conversation. */
        floating?: boolean;
        maxHeight?: number;
    }

    withDefaults(defineProps<Props>(), {
        floating: false,
        maxHeight: undefined,
    });

    const store = useAskUserStore();
    const current = computed(() => store.current);

    const questionsBodyRef = ref<InstanceType<typeof AskUserQuestions> | null>(null);

    // Controlled answers — used to inject "selected by arming delay" disabled state for approval.
    const controlledAnswers = ref<Record<string, AskUserAnswer>>({});

    // 450ms keyboard arm delay for approval kind (prevents accidental Enter).
    const approvalArmed = ref(true);
    let armTimer: ReturnType<typeof setTimeout> | null = null;

    function clearArmTimer(): void {
        if (armTimer) {
            clearTimeout(armTimer);
            armTimer = null;
        }
    }

    function startArmTimer(delayMs: number): void {
        clearArmTimer();
        if (delayMs > 0) {
            approvalArmed.value = false;
            armTimer = setTimeout(() => {
                approvalArmed.value = true;
            }, delayMs);
        } else {
            approvalArmed.value = true;
        }
    }

    // Map current request into a single AskUserQuestion the AskUserQuestions component understands.
    const mappedQuestions = computed<AskUserQuestion[]>(() => {
        const req = current.value;
        if (!req) return [];

        if (req.kind === 'approval') return [];

        if (req.kind === 'confirm') {
            const opts = (req as AskUserConfirmRequest).options;
            return [
                {
                    id: 'confirm',
                    title: opts.title || t('askUser.confirm.fallbackTitle'),
                    subtitle: opts.message || undefined,
                    layout: 'inline',
                    skippable: false,
                    options: [
                        { id: 'ok', title: opts.confirmText || t('askUser.confirm.confirm') },
                        { id: 'cancel', title: opts.cancelText || t('askUser.confirm.cancel') },
                    ],
                },
            ];
        }

        // question
        const qReq = req as AskUserQuestionRequest;
        return qReq.questions.map((q, i) => ({
            id: `q-${i}`,
            title: q.question,
            options: q.options.map((opt) => ({
                title: opt.label,
                description: opt.description,
            })),
            multiSelect: q.multiSelect,
            allowOther: q.allowOther ?? false,
            skippable: true,
            layout: 'stacked' as const,
        }));
    });

    // Handle completion — route per kind.
    function handleComplete(answers: Record<string, AskUserAnswer>): void {
        const req = current.value;
        if (!req) return;

        if (req.kind === 'approval') return;

        if (req.kind === 'confirm') {
            const ans = answers['confirm'];
            const ok = ans?.selectedIds.includes('ok') ?? false;
            if (ok) store.confirmCurrentConfirm();
            else store.cancelCurrentConfirm();
            return;
        }

        // question
        const qReq = req as AskUserQuestionRequest;
        const storeAnswers: StoreAnswer[] = qReq.questions.map((_, i) => {
            const qKey = `q-${i}`;
            const a = answers[qKey];
            if (!a || a.skipped) {
                return { questionIndex: i, selectedLabels: [], skipped: true };
            }
            const selectedLabels = a.selectedIds.map((id) => {
                const optIndex = parseInt(id.replace('o-', ''), 10);
                return qReq.questions[i]?.options[optIndex]?.label ?? id;
            });
            return {
                questionIndex: i,
                selectedLabels,
                otherText: a.otherText?.trim() || undefined,
                skipped: false,
            };
        });
        store.answerCurrentQuestion(storeAnswers);
    }

    function handleSkip(): void {
        // No-op — the question pipeline already records the skipped answer
        // and advances. Final completion is handled in handleComplete.
    }

    function handleApprovalDecision(requestId: string, approved: boolean) {
        if (current.value?.id !== requestId || (approved && !approvalArmed.value)) return;
        if (approved) store.approveCurrentApproval();
        else store.rejectCurrentApproval();
    }

    function handleCancel(): void {
        const req = current.value;
        if (!req) return;
        if (req.kind === 'approval') {
            store.rejectCurrentApproval();
        } else if (req.kind === 'confirm') {
            store.cancelCurrentConfirm();
        } else {
            store.cancelCurrentQuestion();
        }
    }

    // Reset controlled answers + arm timer whenever the current request changes.
    watch(
        () => current.value?.id,
        (id) => {
            controlledAnswers.value = {};
            clearArmTimer();
            if (!id) return;
            const req = current.value;
            if (req?.kind === 'approval') {
                const delayMs =
                    (req as AskUserApprovalRequest).payload.keyboardApproveDelayMs ?? 450;
                startArmTimer(delayMs);
            } else {
                approvalArmed.value = true;
            }
            // Focus first row once mounted.
            nextTick(() => {
                nextTick(() => focusFirstRow());
            });
        },
        { immediate: true }
    );

    function focusFirstRow(): void {
        const root = (questionsBodyRef.value as { rootRef?: HTMLElement } | null)?.rootRef;
        if (!root) return;
        const firstRow = root.querySelector('[data-proximity-index="0"]') as HTMLElement | null;
        if (firstRow) {
            firstRow.focus({ preventScroll: true });
        } else {
            root.focus({ preventScroll: true });
        }
    }

    onUnmounted(() => {
        clearArmTimer();
    });
</script>
