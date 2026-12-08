// @ts-check
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import vue from '@astrojs/vue';
import Icons from 'unplugin-icons/vite';

// The homepage's product mocks render the desktop app's own Vue components, vendored from
// apps/desktop/src into src/vendor/desktop (see docs/homepage-content.md). These aliases
// mirror the desktop app's, and point its few runtime dependencies at static stubs.
const vendor = (p = '') => fileURLToPath(new URL(`./src/vendor/desktop/${p}`, import.meta.url));

// https://astro.build/config
export default defineConfig({
	site: 'https://touch-ai.org/',
	integrations: [
		starlight({
			title: 'TouchAI',
			disable404Route: true,
			social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/TouchAI-org/TouchAI' }],
			sidebar: [
			],
		}),
		vue(),
	],
	vite: {
		plugins: [Icons({ compiler: 'vue3' })],
		resolve: {
			alias: [
				{ find: '@tiptap/vue-3', replacement: vendor('stubs/tiptap-vue-3.ts') },
				{ find: 'markstream-vue', replacement: vendor('stubs/markstream-vue.ts') },
				{ find: /^@components\//, replacement: vendor('components/') },
				{ find: /^@composables\//, replacement: vendor('composables/') },
				{ find: /^@utils\//, replacement: vendor('utils/') },
				{ find: /^@styles\//, replacement: vendor('styles/') },
				{ find: /^@assets\//, replacement: vendor('assets/') },
				{ find: /^@\//, replacement: vendor() },
			],
		},
	},
});
