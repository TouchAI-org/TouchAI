<script setup lang="ts">
    import { computed, onUnmounted, ref, watch } from 'vue';

    import {
        splitStreamCharacters,
        STREAMED_TEXT_BLUR_DURATION_MS,
    } from '@/composables/usePacedStreamText';

    interface Props {
        text: string;
        animate: boolean;
    }

    const props = defineProps<Props>();
    const birthTimes = ref(new Map<number, number>());
    let previousText: string | undefined;
    let cleanupTimer: ReturnType<typeof setTimeout> | null = null;

    interface CharacterSegment {
        key: string;
        text: string;
        active: boolean;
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
        const characters = splitStreamCharacters(props.text);
        const activeIndexes = birthTimes.value;
        if (characters.length === 0) return [];

        let start = characters.length;
        for (const index of activeIndexes.keys()) start = Math.min(start, index);
        if (start < characters.length) {
            while (start > 0 && isWordCharacter(characters[start - 1] ?? ' ')) start -= 1;
        }

        const result: DisplayGroup[] = [];
        if (start > 0) {
            result.push({
                key: 'settled-prefix',
                nowrap: false,
                segments: [
                    {
                        key: 'settled-prefix-text',
                        text: characters.slice(0, start).join(''),
                        active: false,
                    },
                ],
            });
        }

        let index = start;
        while (index < characters.length) {
            const group: DisplayGroup = {
                key: `group-${index}`,
                nowrap: isWordCharacter(characters[index] ?? ' '),
                segments: [],
            };
            const appendCharacter = (characterIndex: number) => {
                const character = characters[characterIndex] ?? '';
                const active = activeIndexes.has(characterIndex);
                const previous = group.segments[group.segments.length - 1];
                if (!active && previous && !previous.active) {
                    previous.text += character;
                } else {
                    group.segments.push({
                        key: `character-${characterIndex}`,
                        text: character,
                        active,
                    });
                }
            };

            appendCharacter(index);
            index += 1;
            while (
                group.nowrap &&
                index < characters.length &&
                isWordCharacter(characters[index] ?? ' ')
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

            if (nextText.startsWith(previous)) {
                if (animate) {
                    const previousCount = splitStreamCharacters(previous).length;
                    const nextCharacters = splitStreamCharacters(nextText);
                    for (let index = previousCount; index < nextCharacters.length; index += 1) {
                        nextBirthTimes.set(index, now());
                    }
                }
            } else {
                nextBirthTimes.clear();
                if (animate) {
                    splitStreamCharacters(nextText).forEach((_, index) => {
                        nextBirthTimes.set(index, now());
                    });
                }
            }

            previousText = nextText;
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
                    <span v-if="segment.active" class="touchai-stream-blur-unit">
                        {{ segment.text }}
                    </span>
                    <template v-else>{{ segment.text }}</template>
                </template>
            </span>
            <template v-for="segment in group.segments" v-else :key="segment.key">
                <span v-if="segment.active" class="touchai-stream-blur-unit">
                    {{ segment.text }}
                </span>
                <template v-else>{{ segment.text }}</template>
            </template>
        </template>
    </span>
</template>
