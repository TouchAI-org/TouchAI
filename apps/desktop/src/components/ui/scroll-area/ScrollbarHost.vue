<script setup lang="ts">
    import { onMounted, onUnmounted } from 'vue';

    import { installScrollbars } from './activity';

    defineOptions({ render: () => null });
    let dispose: (() => void) | undefined;
    onMounted(() => {
        dispose = installScrollbars(document);
    });
    onUnmounted(() => dispose?.());
</script>
