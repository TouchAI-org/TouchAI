<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'KnowledgeNoteDialog',
    });

    import { Button } from '@components/ui/button';
    import {
        Dialog,
        DialogContent,
        DialogFooter,
        DialogHeader,
        DialogTitle,
    } from '@components/ui/dialog';
    import { useConfirm } from '@composables/useConfirm';
    import { useId, nextTick, onBeforeUnmount, ref, watch } from 'vue';

    import type { KnowledgeReadResult } from '@/app/api/search/queries';
    import { useSearchApi } from '@/app/api/search/queries';
    import { t } from '@/i18n';

    import { beginKnowledgeConfirm } from './knowledgeKeyboard';

    interface KnowledgeNoteTarget {
        itemId: string;
        note: string;
        expectedNote: string | null;
    }

    interface Props {
        open: boolean;
        target?: KnowledgeNoteTarget | null;
    }

    interface Emits {
        (e: 'saved', item: KnowledgeReadResult): void;
        (e: 'unavailable', id: string): void;
        (e: 'reload', request: { id: string; request: string }): void;
        (e: 'dismiss'): void;
    }

    const props = withDefaults(defineProps<Props>(), { target: null });
    const emit = defineEmits<Emits>();
    const searchApi = useSearchApi();
    const { confirm } = useConfirm();
    const inputId = useId();
    const input = ref<HTMLTextAreaElement | null>(null);
    const itemId = ref('');
    const draft = ref('');
    const token = ref<string | null>(null);
    const pristine = ref('');
    const armed = ref(false);
    const saving = ref(false);
    const reloading = ref(false);
    const asking = ref(false);
    const status = ref<'idle' | 'failed' | 'conflict' | 'unavailable' | 'read-failed'>('idle');
    let session = 0;
    let reloadSeq = 0;
    let reloadToken = '';

    /** Closing or unmounting spends every reload request and the focus it would take. */
    function abandon() {
        session += 1;
        reloadToken = '';
        reloading.value = false;
    }

    /** The snapshot this editor saves against, without touching what it is waiting on. */
    function stage(target: KnowledgeNoteTarget) {
        itemId.value = target.itemId;
        draft.value = target.note;
        pristine.value = target.note;
        token.value = target.expectedNote;
        armed.value = true;
        saving.value = false;
        status.value = 'idle';
    }

    /** A reload answer may not step on a discard prompt the user has not answered. */
    function focusEditor() {
        const epoch = session;
        void nextTick(() => {
            if (epoch === session) input.value?.focus({ preventScroll: true });
        });
    }

    // A late answer may not edit a snapshot the user has already replaced.
    function arm(target: KnowledgeNoteTarget) {
        session += 1;
        reloadToken = '';
        reloading.value = false;
        asking.value = false;
        stage(target);
        focusEditor();
    }

    /** Closing is an abandon path: in-flight answers must not touch a later editor. */
    watch(
        () => [props.open, props.target] as const,
        ([open, target]) => {
            if (open && target) arm(target);
            else if (!open) abandon();
        },
        { immediate: true }
    );

    onBeforeUnmount(() => {
        abandon();
    });

    const STATUS_KEYS = {
        failed: 'search.results.knowledgeNoteSaveFailed',
        conflict: 'search.results.knowledgeNoteConflict',
        unavailable: 'search.results.unavailable',
        'read-failed': 'search.results.knowledgeReadFailed',
    } as const;

    const statusText = () => (status.value === 'idle' ? '' : t(STATUS_KEYS[status.value]));

    async function save() {
        if (!armed.value || saving.value || reloading.value || asking.value) return;
        const epoch = session;
        const id = itemId.value;
        const expected = token.value;
        const note = draft.value;
        saving.value = true;
        status.value = 'idle';
        try {
            const result = await searchApi.updateKnowledgeNote(id, note, expected);
            if (epoch !== session) return;
            if (result.status === 'updated') {
                emit('saved', result.item);
                return;
            }
            armed.value = false;
            status.value = result.status;
            if (result.status === 'unavailable') emit('unavailable', id);
        } catch {
            if (epoch === session) status.value = 'failed';
        } finally {
            if (epoch === session) saving.value = false;
        }
    }

    async function askDiscard(): Promise<boolean> {
        if (draft.value === pristine.value) return true;
        const epoch = session;
        asking.value = true;
        const endKnowledgeConfirm = beginKnowledgeConfirm();
        try {
            return await confirm({
                message: t('search.results.knowledgeNoteDiscard'),
                confirmText: t('search.results.knowledgeNoteDiscardAction'),
                cancelText: t('common.cancel'),
                type: 'warning',
            });
        } finally {
            endKnowledgeConfirm();
            if (epoch === session) asking.value = false;
        }
    }

    // A reload is read-only, so it never holds the local abandon path shut.
    async function requestClose() {
        if (saving.value || asking.value) return;
        const epoch = session;
        if (!(await askDiscard())) return;
        if (epoch !== session || saving.value) return;
        emit('dismiss');
    }

    /** The reload is a request about one frozen row; the answer only lands on that request. */
    async function requestReload() {
        if (saving.value || reloading.value || asking.value || !itemId.value) return;
        const epoch = session;
        const id = itemId.value;
        if (!(await askDiscard())) return;
        if (epoch !== session || saving.value || reloading.value || itemId.value !== id) return;
        reloadSeq += 1;
        reloadToken = `${session}:${reloadSeq}`;
        reloading.value = true;
        status.value = 'idle';
        emit('reload', { id, request: reloadToken });
    }

    /** The dismiss event is owned here, so the answer does not depend on listener order. */
    function onEscapeKeyDown(event: KeyboardEvent) {
        event.preventDefault();
        if (event.isComposing || event.keyCode === 229) return;
        void requestClose();
    }

    function onDismissAttempt(next: boolean) {
        if (next) return;
        void requestClose();
    }

    defineExpose({
        rearm(target: KnowledgeNoteTarget | null, request: string) {
            if (!props.open || request !== reloadToken || !reloading.value) return;
            reloadToken = '';
            reloading.value = false;
            if (!target) {
                armed.value = false;
                status.value = 'unavailable';
                return;
            }
            if (target.itemId !== itemId.value) return;
            // The reload was agreed in this session, so its answer restages rather than reopens.
            stage(target);
            if (!asking.value) focusEditor();
        },
        reloadFailed(request: string) {
            if (!props.open || request !== reloadToken || !reloading.value) return;
            reloadToken = '';
            reloading.value = false;
            status.value = 'read-failed';
        },
    });
</script>

<template>
    <Dialog :open="props.open" @update:open="onDismissAttempt">
        <DialogContent
            :inert="!props.open || undefined"
            class="w-full max-w-lg rounded-xl border border-border bg-surface-floating p-6 font-serif shadow-xl"
            @escape-key-down="onEscapeKeyDown"
        >
            <div
                :data-knowledge-note-dialog="props.open ? itemId : undefined"
                class="flex min-w-0 flex-col gap-4"
            >
                <DialogHeader>
                    <DialogTitle tone="strong">
                        {{ t('search.results.knowledgeEditNote') }}
                    </DialogTitle>
                </DialogHeader>
                <div class="flex flex-col gap-2">
                    <label class="text-sm font-medium" :for="inputId">
                        {{ t('search.results.myNote') }}
                    </label>
                    <textarea
                        :id="inputId"
                        ref="input"
                        v-model="draft"
                        data-testid="knowledge-note-input"
                        :disabled="saving || reloading"
                        rows="8"
                        :aria-describedby="status === 'idle' ? undefined : 'knowledge-note-status'"
                        class="w-full resize-y rounded-lg border border-border bg-transparent p-3 text-sm leading-6 outline-none focus-visible:border-border-strong"
                    ></textarea>
                </div>
                <p
                    v-if="status !== 'idle'"
                    id="knowledge-note-status"
                    role="alert"
                    :data-status="status"
                    data-testid="knowledge-note-status"
                    class="text-xs leading-5 text-text-danger"
                >
                    {{ statusText() }}
                </p>
                <DialogFooter>
                    <Button
                        data-testid="knowledge-note-cancel"
                        variant="outline-neutral"
                        :disabled="saving"
                        @click="requestClose"
                    >
                        {{ t('common.cancel') }}
                    </Button>
                    <Button
                        v-if="status !== 'idle' && status !== 'failed'"
                        data-testid="knowledge-note-reload"
                        variant="outline-neutral"
                        :disabled="saving || reloading"
                        @click="requestReload"
                    >
                        {{ t('search.results.knowledgeNoteReload') }}
                    </Button>
                    <Button
                        data-testid="knowledge-note-save"
                        :disabled="saving || reloading || !armed"
                        @click="save"
                    >
                        {{ t('common.save') }}
                    </Button>
                </DialogFooter>
            </div>
        </DialogContent>
    </Dialog>
</template>
