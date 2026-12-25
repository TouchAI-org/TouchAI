<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import { Badge } from '@components/ui/badge';
    import { Tooltip } from '@components/ui/tooltip';
    import { computed } from 'vue';

    import type { ModelType } from '@/app/api/models/catalog';
    import { type MessageKey, t } from '@/i18n';

    const props = withDefaults(defineProps<{ types?: readonly ModelType[]; plain?: boolean }>(), {
        types: () => [],
        plain: false,
    });
    type DisplayType = ModelType | 'unknown';
    const appearances: Record<
        DisplayType,
        {
            icon: AppIconName;
            label: Extract<MessageKey, `model.type.${string}`>;
            description: Extract<MessageKey, `model.type.${string}`>;
            tone: 'blue' | 'purple' | 'indigo' | 'orange' | 'gray';
        }
    > = {
        chat: {
            icon: 'chat-history',
            label: 'model.type.chat',
            description: 'model.type.description.chat',
            tone: 'blue',
        },
        image: {
            icon: 'image',
            label: 'model.type.image',
            description: 'model.type.description.image',
            tone: 'purple',
        },
        embedding: {
            icon: 'network',
            label: 'model.type.embedding',
            description: 'model.type.description.embedding',
            tone: 'indigo',
        },
        rerank: {
            icon: 'list-ordered',
            label: 'model.type.rerank',
            description: 'model.type.description.rerank',
            tone: 'orange',
        },
        unknown: {
            icon: 'information-circle',
            label: 'model.type.unknown',
            description: 'model.type.unknown',
            tone: 'gray',
        },
    };
    const icons = computed(() => {
        const types: readonly DisplayType[] = props.types?.length ? props.types : ['unknown'];
        return types.map((type) => ({ type, ...appearances[type] }));
    });
</script>

<template>
    <span class="inline-flex shrink-0 items-center gap-1 align-middle">
        <Tooltip v-for="icon in icons" :key="icon.type" as-child :text="t(icon.description)">
            <span
                v-if="props.plain"
                data-model-type-icon
                class="inline-flex size-4 shrink-0 items-center justify-center text-text-tertiary"
                role="img"
                :aria-label="t(icon.label)"
            >
                <AppIcon :name="icon.icon" class="size-3" aria-hidden="true" />
            </span>
            <Badge v-else variant="icon" :tone="icon.tone" role="img" :aria-label="t(icon.label)">
                <AppIcon :name="icon.icon" class="size-3" aria-hidden="true" />
            </Badge>
        </Tooltip>
    </span>
</template>
