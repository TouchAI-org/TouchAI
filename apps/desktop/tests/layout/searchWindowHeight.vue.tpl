<!-- The browser runner inserts SearchView's production layout and measurement code. -->
<script setup lang="ts">
    import { computed, nextTick, ref } from 'vue';
    import ConversationPanel from '../../src/views/SearchView/components/ConversationPanel/index.vue';
    import AskUserPanel from '../../src/views/SearchView/components/AskUser/AskUserPanel.vue';
    import ImageSettingsPanel from '../../src/views/SearchView/components/ImageSettingsPanel.vue';
    import { useAskUserStore } from '../../src/stores/askUser';
    import SearchBar from 'probe:searchbar';
    import { useMotion } from '../../src/composables/useMotion';
    import {
        SEARCH_SURFACE_MOTION,
        SEARCH_SURFACE_EASING,
        SEARCH_SURFACE_REVEAL_EASING,
    } from '../../src/config/searchWindow';
    import QuickSearchPanel from 'probe:quicksearch';
    import { useSearchWindowResize } from '../../src/views/SearchView/composables/useSearchWindowResize';
    import { resolveAutoSessionPanelHeight } from '../../src/views/SearchView/windowSizing';
    const pageContent = ref(null),
        pageContainer = ref(null),
        searchViewCard = ref(null),
        conversationPanel = ref(null),
        conversationContainer = ref(null),
        inputArea = ref(null),
        pickerContainer = ref(null);
    const imageSettingsOpen = ref(false);
    const imageSettingsPanel = ref(null);
    const imageDraft = ref({});
    const modelCapabilities = { imageControls: { size: true, quality: true, maxCount: 3 } };
    const viewReady = ref(false),
        conversationStartedCompact = ref(false),
        sessionHistory = ref([]),
        isLoading = ref(false),
        searchWindowDefaultSize = ref({ width: window.probeWidth, height: 60 });
    const quickSearchOpen = ref(false),
        skillAutocompleteOpen = ref(false),
        quickSearchHandoff = ref(false),
        quickSearchHandoffShell = ref(null),
        quickSearchPanel = ref(null),
        skillPickerPanel = ref(null),
        quickSearchEligible = ref(true),
        fileSearchEnabled = ref(true),
        skillPickerMaxHeight = ref(420),
        filePickerMaxHeight = ref(420),
        activeOverlay = ref('none'),
        askUserArea = ref(null);
    const quickSearchRevealPhase = ref('idle'),
        askUserStore = useAskUserStore();
    const floatingPicker = computed(
        () => sessionHistory.value.length > 0 && !quickSearchHandoff.value
    );
    const {
        contentReady: searchViewContentReady,
        cardHeight: cardPixelHeight,
        measurementHold: surfaceMeasurementHold,
        fillConversationAvailableHeight,
        autoCollapseContentHeight,
        askUserMaxHeight,
        isMaximized,
        effectiveWindowMaximized,
        settledWindowMaximized,
        panelStyle,
        cardStyle,
        isCardGrowing,
        playSessionExpandAnimation,
        remeasureTargetHeight,
        measureTargetHeight,
        scheduleMeasurement: scheduleContentMeasurement,
        ...resize
    } = useSearchWindowResize({
        askUserOpen: computed(() => Boolean(askUserStore.current)),
        imageSettingsOpen,
        target: pageContent,
        inputArea,
        picker: pickerContainer,
        floatingPicker,
        measureContentHeight: measurePageContentHeight,
        card: searchViewCard,
        sessionCount: computed(() => sessionHistory.value.length),
        quickSearchOpen,
        skillAutocompleteOpen,
        defaultSize: searchWindowDefaultSize,
        ready: viewReady,
    });
    const { duration } = useMotion();
    const startSearchPanelDragging = () => {};
    const surfaceAnimationDuration = computed(() =>
        duration(SEARCH_SURFACE_MOTION.durationMs)
    );
    /* __SURFACE_STYLE__ */
    /* __CONTENT_STYLES__ */
    /* __MEASURE_CONTENT__ */
    /* __CONVERSATION_RESIZE__ */
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));

    const message = {
        id: 'assistant',
        role: 'assistant',
        content: '',
        parts: [],
        timestamp: 1,
        isStreaming: true,
    };
    const user = {
        id: 'user',
        role: 'user',
        content: 'Layout regression',
        parts: [],
        timestamp: 1,
    };
    const read = () => {
        const card = searchViewCard.value.getBoundingClientRect(),
            toolbar = document.querySelector('.toolbar-fade-overlay')?.getBoundingClientRect();
        const content = pageContent.value;
        return {
            t: performance.now(),
            card: card.height,
            toolbar: toolbar ? toolbar.top - card.top : null,
            page: content.getBoundingClientRect().height,
            input:
                document.querySelector('[data-testid=search-bar]')?.getBoundingClientRect().bottom -
                card.bottom,
            measure: Math.max(
                content.scrollHeight,
                content.offsetHeight,
                content.getBoundingClientRect().height
            ),
            monitor: resize.monitorHost.value,
            native: resize.currentHeight.value,
        };
    };
    window.probe = {
        async setImageSettings(open) {
            if (!viewReady.value) {
                viewReady.value = true;
                await nextTick();
                await resize.syncWindowState();
            }
            imageSettingsOpen.value = open;
            await nextTick();
            scheduleContentMeasurement();
        },
        async outputGrowth() {
            const thought = {
                id: 'reasoning', type: 'reasoning', isStreaming: true,
                content: 'Checking the input.\n'.repeat(6).trim(),
            };
            const toolCall = {
                id: 'shell', name: 'Bash', namespacedName: 'builtin__bash', source: 'builtin',
                arguments: { command: 'echo result' }, status: 'executing',
                result: 'Shell: bash\n\n' + 'result\n'.repeat(32),
            };
            const shell = { id: 'command', type: 'tool_call', toolCall };
            const answer = { id: 'answer', type: 'text', content: 'Answer line\n'.repeat(45) };
            const snapshot = () => ({
                height: read().card,
                width: searchViewCard.value.getBoundingClientRect().width,
                open: [...document.querySelectorAll('.reasoning-trigger, .tool-call-bash-wrapper .tool-call-log-button')]
                    .map(el => el.ariaExpanded === 'true'),
            });
            const show = async (parts) => {
                sessionHistory.value = [user, { ...message, parts }];
                await pause(700);
                return snapshot();
            };
            conversationStartedCompact.value = true;
            const short = await show([thought]);
            const done = { ...thought, isStreaming: false };
            const shortDone = await show([done]);
            const tall = await show([done, shell]);
            const finishedShell = { ...shell, toolCall: { ...toolCall, status: 'completed' } };
            const bothDone = await show([done, finishedShell]);
            let sample = true;
            const heights = [];
            const frame = () => {
                heights.push(read().card);
                if (sample) requestAnimationFrame(frame);
            };
            frame();
            const full = await show([done, finishedShell, answer]);
            sample = false;
            const minimumDuringFold = Math.min(...heights);

            // A single large chunk can finish the thought and fill the window in one render.
            sessionHistory.value = [];
            await nextTick();
            await resize.resetSearchWindowBounds();
            const beforeBurst = await show([thought]);
            let heightAtFold = null;
            const trigger = document.querySelector('.reasoning-trigger');
            const observer = new MutationObserver(() => {
                if (trigger.ariaExpanded === 'false') heightAtFold = read().card;
            });
            observer.observe(trigger, { attributes: true, attributeFilter: ['aria-expanded'] });
            const afterBurst = await show([done, answer]);
            observer.disconnect();
            conversationStartedCompact.value = false;
            return { short, shortDone, tall, bothDone, full, minimumDuringFold, beforeBurst, afterBurst, heightAtFold };
        },
        async approval() {
            const samples = [];
            let approvedFromKeyboard = false;
            const record = () => {
                const geometry = read();
                samples.push({
                    ...geometry,
                    cardScroll: searchViewCard.value.scrollTop,
                    pageScroll: pageContent.value.scrollTop,
                });
            };
            const sample = () => {
                record();
                if (sampling) requestAnimationFrame(sample);
            };
            let sampling = true;
            sample();
            askUserStore.enqueueApproval(
                {
                    callId: 'layout-approval',
                    title: 'Run shell command',
                    command: Array.from({ length: 12 }, (_, index) => `echo "Line ${index + 1}"`).join('\n'),
                    keyboardApproveDelayMs: 0,
                },
                (approved) => { approvedFromKeyboard = approved; }
            );
            await nextTick();
            await nextTick();
            await nextTick();
            record();
            await pause(750);
            sampling = false;
            const card = searchViewCard.value.getBoundingClientRect();
            const approval = document
                .querySelector('[data-testid="ask-user-panel"]')
                .getBoundingClientRect();
            const toolbar = document.querySelector('.toolbar-fade-overlay').getBoundingClientRect();
            const editor = document.querySelector('[data-testid="search-bar"]').getBoundingClientRect();
            const bounds = {
                aboveEditor: editor.top - approval.bottom,
                belowToolbar: approval.top - toolbar.bottom,
                editorBottom: editor.bottom - card.bottom,
            };
            document.activeElement?.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
            );
            await pause(750);
            return { samples, approvedFromKeyboard, bounds };
        },
        focusConversation() {
            conversationPanel.value.focus();
        },
        async remeasureManual() {
            const samples = [];
            let stopped = false;
            const sample = () => {
                samples.push(read());
                if (!stopped) requestAnimationFrame(sample);
            };
            sample();
            await remeasureTargetHeight();
            await pause(750);
            stopped = true;
            return samples;
        },
        async failResize() {
            const input = document.querySelector('[data-testid=search-bar]');
            input.style.height = '160px';
            await pause(750);
            window.rejectResizes = true;
            const before = window.commits.length;
            input.style.height = '60px';
            await pause(900);
            const first = window.commits.length - before;
            await pause(900);
            const later = window.commits.length - before;
            window.rejectResizes = false;
            await remeasureTargetHeight();
            await pause(750);
            return { first, later, ...read() };
        },
        async resizeInput(height) {
            document.querySelector('[data-testid=search-bar]').style.height = `${height}px`;
            await pause(750);
            return read();
        },
        async manual() {
            resize.beginLogicalPanelResize();
            await resize.previewLogicalPanelResize({ width: 750, height: 850 });
            await resize.commitLogicalPanelResize();
            await pause(400);
            return read();
        },
        async maximize() {
            await resize.toggleMaximize();
            await pause(400);
            return read();
        },
        async handoff() {
            sessionHistory.value = [];
            quickSearchOpen.value = true;
            quickSearchRevealPhase.value = 'open';
            await nextTick();
            await remeasureTargetHeight();
            await pause(80);
            surfaceMeasurementHold.value = true;
            quickSearchHandoff.value = true;
            quickSearchRevealPhase.value = 'handoff';
            sessionHistory.value = [user, { ...message }];
            await nextTick();
            const height = measureTargetHeight();
            await playSessionExpandAnimation(height);
            await pause(400);
            quickSearchOpen.value = false;
            quickSearchHandoff.value = false;
            surfaceMeasurementHold.value = false;
            await pause(700);
            return { height, ...read() };
        },
        async reopen() {
            surfaceMeasurementHold.value = true;
            sessionHistory.value = [user, { ...message }];
            await nextTick();
            const height = measureTargetHeight();
            await playSessionExpandAnimation(height);
            surfaceMeasurementHold.value = false;
            await pause(700);
            return { height, ...read() };
        },
        async start() {
            await pause(30);
            viewReady.value = true;
            await pause(80);
            await resize.syncWindowState();
            surfaceMeasurementHold.value = true;
            sessionHistory.value = [user, { ...message }];
            isLoading.value = true;
            await nextTick();
            const measured = measureTargetHeight();
            await playSessionExpandAnimation(measured);
            surfaceMeasurementHold.value = false;
            await pause(700);
            return read();
        },
        async cancel() {
            sessionHistory.value = [
                user,
                {
                    ...message,
                    id: 'cancelled',
                    isStreaming: false,
                    isCancelled: true,
                    content: '请求已取消',
                },
            ];
            isLoading.value = false;
            await nextTick();
            await pause(700);
            return read();
        },
        async stream() {
            const samples = [];
            let stop = false;
            const sample = () => {
                samples.push(read());
                if (!stop) requestAnimationFrame(sample);
            };
            sample();
            for (let i = 1; i <= 12; i++) {
                const text = Array.from({ length: i }, () => 'A streaming line').join('\n');
                sessionHistory.value = [
                    user,
                    {
                        ...message,
                        content: text,
                        parts: [{ id: 'text', type: 'text', content: text }],
                    },
                ];
                await pause(80);
            }
            await pause(800);
            stop = true;
            return samples;
        },
    };
</script>
