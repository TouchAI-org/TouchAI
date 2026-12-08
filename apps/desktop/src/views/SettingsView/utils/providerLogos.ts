// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

const rawProviderLogos = import.meta.glob<{ default: string }>('@assets/logos/providers/*', {
    eager: true,
});

export const providerLogos: Record<string, string> = {};

for (const [path, mod] of Object.entries(rawProviderLogos)) {
    const fileName = path.split('/').pop();
    if (fileName && mod.default) {
        providerLogos[fileName] = mod.default;
    }
}
