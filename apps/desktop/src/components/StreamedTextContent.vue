<script setup lang="ts">
    import { computed, onUnmounted, ref, watch } from 'vue';

    import {
        splitStreamCharacters,
        STREAMED_TEXT_BLUR_DURATION_MS,
        STREAMED_TEXT_RENDER_INTERVAL_MS,
    } from '@/composables/useStreamedText';

    interface Props {
        text: string;
        animate: boolean;
        keepWordsTogether?: boolean;
    }

    const props = withDefaults(defineProps<Props>(), { keepWordsTogether: true });
    const birthTimes = ref(new Map<number, number>());
    const characters = ref<string[]>([]);
    const characterOffsets = ref<number[]>([0]);
    let previousText: string | undefined;
    let previousUpdateTime: number | null = null;
    let cleanupTimer: ReturnType<typeof setTimeout> | null = null;

    interface CharacterSegment {
        key: string;
        text: string;
        active: boolean;
        animationDelay?: string;
    }

    interface DisplayGroup {
        key: string;
        nowrap: boolean;
        segments: CharacterSegment[];
    }

    function isWordCharacter(character: string): boolean {
        return !/[\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u.test(
            character
        );
    }

    const segments = computed<DisplayGroup[]>(() => {
        const currentCharacters = characters.value;
        const activeIndexes = birthTimes.value;
        const renderTime = now();
        if (currentCharacters.length === 0) return [];

        let start = currentCharacters.length;
        for (const index of activeIndexes.keys()) start = Math.min(start, index);
        if (props.keepWordsTogether && start < currentCharacters.length) {
            while (start > 0 && isWordCharacter(currentCharacters[start - 1] ?? ' ')) start -= 1;
        }

        const result: DisplayGroup[] = [];
        if (start > 0) {
            result.push({
                key: 'settled-prefix',
                nowrap: false,
                segments: [
                    {
                        key: 'settled-prefix-text',
                        text: props.text.slice(0, characterOffsets.value[start] ?? 0),
                        active: false,
                    },
                ],
            });
        }

        let index = start;
        while (index < currentCharacters.length) {
            const group: DisplayGroup = {
                key: `group-${index}`,
                nowrap: props.keepWordsTogether && isWordCharacter(currentCharacters[index] ?? ' '),
                segments: [],
            };
            const appendCharacter = (characterIndex: number) => {
                const character = currentCharacters[characterIndex] ?? '';
                const active = activeIndexes.has(characterIndex);
                const bornAt = activeIndexes.get(characterIndex);
                const previous = group.segments[group.segments.length - 1];
                if (!active && previous && !previous.active) {
                    previous.text += character;
                } else {
                    group.segments.push({
                        key: `character-${characterIndex}`,
                        text: character,
                        active,
                        animationDelay:
                            active && bornAt !== undefined
                                ? `${Math.min(0, bornAt - renderTime)}ms`
                                : undefined,
                    });
                }
            };

            appendCharacter(index);
            index += 1;
            while (
                group.nowrap &&
                index < currentCharacters.length &&
                isWordCharacter(currentCharacters[index] ?? ' ')
            ) {
                appendCharacter(index);
                index += 1;
            }
            result.push(group);
        }

        return result;
    });

    function now(): number {
        return typeof performance === 'undefined' ? Date.now() : performance.now();
    }

    function scheduleCleanup(): void {
        if (cleanupTimer !== null) {
            clearTimeout(cleanupTimer);
            cleanupTimer = null;
        }

        let oldestBirth = Number.POSITIVE_INFINITY;
        for (const bornAt of birthTimes.value.values()) {
            oldestBirth = Math.min(oldestBirth, bornAt);
        }
        if (!Number.isFinite(oldestBirth)) return;

        cleanupTimer = setTimeout(
            () => {
                cleanupTimer = null;
                const threshold = now() - STREAMED_TEXT_BLUR_DURATION_MS;
                birthTimes.value = new Map(
                    Array.from(birthTimes.value).filter(([, bornAt]) => bornAt > threshold)
                );
                scheduleCleanup();
            },
            Math.max(0, oldestBirth + STREAMED_TEXT_BLUR_DURATION_MS - now())
        );
    }

    watch(
        () => [props.text, props.animate] as const,
        ([nextText, animate]) => {
            const previous = previousText ?? '';
            const nextBirthTimes = new Map(birthTimes.value);
            const updatedAt = now();
            const previousCount = characters.value.length;
            let nextCharacters = characters.value;

            if (nextText.startsWith(previous)) {
                const suffix = nextText.slice(previous.length);
                if (suffix.length > 0) {
                    const previousLastCharacter = nextCharacters.pop() ?? '';
                    if (previousLastCharacter) characterOffsets.value.pop();
                    const newTail = splitStreamCharacters(previousLastCharacter + suffix);
                    for (const character of newTail) {
                        nextCharacters.push(character);
                        characterOffsets.value.push(
                            (characterOffsets.value[characterOffsets.value.length - 1] ?? 0) +
                                character.length
                        );
                    }
                }
                if (animate) {
                    const newCount = nextCharacters.length - previousCount;
                    const elapsed = Math.min(
                        previousUpdateTime === null
                            ? STREAMED_TEXT_RENDER_INTERVAL_MS
                            : updatedAt - previousUpdateTime,
                        STREAMED_TEXT_RENDER_INTERVAL_MS
                    );
                    const characterInterval = newCount > 0 ? elapsed / newCount : 0;
                    for (let index = previousCount; index < nextCharacters.length; index += 1) {
                        const positionInBatch = index - previousCount;
                        nextBirthTimes.set(
                            index,
                            updatedAt - (newCount - positionInBatch - 1) * characterInterval
                        );
                    }
                }
            } else {
                nextCharacters = splitStreamCharacters(nextText);
                characters.value = nextCharacters;
                characterOffsets.value = [0];
                for (const character of nextCharacters) {
                    characterOffsets.value.push(
                        (characterOffsets.value[characterOffsets.value.length - 1] ?? 0) +
                            character.length
                    );
                }
                nextBirthTimes.clear();
                if (animate) {
                    const characterInterval =
                        STREAMED_TEXT_RENDER_INTERVAL_MS / Math.max(1, nextCharacters.length);
                    nextCharacters.forEach((_, index) => {
                        nextBirthTimes.set(
                            index,
                            updatedAt - (nextCharacters.length - index - 1) * characterInterval
                        );
                    });
                }
            }

            characters.value = nextCharacters;
            previousText = nextText;
            previousUpdateTime = updatedAt;
            birthTimes.value = nextBirthTimes;
            scheduleCleanup();
        },
        { immediate: true, flush: 'sync' }
    );

    onUnmounted(() => {
        if (cleanupTimer !== null) clearTimeout(cleanupTimer);
    });
</script>

<template>
    <span class="touchai-streamed-text">
        <template v-for="group in segments" :key="group.key">
            <span v-if="group.nowrap" class="touchai-stream-word">
                <template v-for="segment in group.segments" :key="segment.key">
                    <span
                        v-if="segment.active"
                        class="touchai-stream-blur-unit"
                        :style="{ '--stream-unit-delay': segment.animationDelay }"
                    >
                        {{ segment.text }}
                    </span>
                    <template v-else>{{ segment.text }}</template>
                </template>
            </span>
            <template v-for="segment in group.segments" v-else :key="segment.key">
                <span
                    v-if="segment.active"
                    class="touchai-stream-blur-unit"
                    :style="{ '--stream-unit-delay': segment.animationDelay }"
                >
                    {{ segment.text }}
                </span>
                <template v-else>{{ segment.text }}</template>
            </template>
        </template>
    </span>
</template>
