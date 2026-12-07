const normalizeStat = (value: unknown) => {
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? Math.round(num) : null;
};

const statsRoot = document.querySelector<HTMLElement>('[data-github-stats]');

if (statsRoot) {
    const repoPath = statsRoot.dataset.repoPath || 'TouchAI-org/TouchAI';
    const apiUrl = statsRoot.dataset.repoApiUrl || `https://api.github.com/repos/${repoPath}`;
    const statNodes = {
        stars: document.querySelectorAll<HTMLElement>('[data-github-stat="stars"]'),
        forks: document.querySelectorAll<HTMLElement>('[data-github-stat="forks"]'),
    };
    const formatter = new Intl.NumberFormat('en-US');
    const current = {
        stars: normalizeStat(statsRoot.dataset.initialStars),
        forks: normalizeStat(statsRoot.dataset.initialForks),
    };

    const render = (loading = false) => {
        for (const [key, nodes] of Object.entries(statNodes)) {
            const value = current[key as keyof typeof current];
            const text = value == null ? '--' : formatter.format(value);
            nodes.forEach((node) => {
                node.textContent = text;
                node.dataset.loading = String(loading);
            });
        }

        statsRoot.setAttribute('aria-busy', String(loading));
    };

    const refresh = async () => {
        render(true);

        try {
            const response = await fetch(apiUrl, {
                cache: 'no-store',
                headers: {
                    Accept: 'application/vnd.github+json',
                    'X-GitHub-Api-Version': '2022-11-28',
                },
            });
            if (!response.ok) return;

            const data: unknown = await response.json();
            if (!data || typeof data !== 'object') return;

            const record = data as Record<string, unknown>;
            current.stars = normalizeStat(record.stargazers_count) ?? current.stars;
            current.forks = normalizeStat(record.forks_count) ?? current.forks;
            render();
        } catch {
            // Keep the build-time values when GitHub is unreachable.
        } finally {
            statsRoot.setAttribute('aria-busy', 'false');
        }
    };

    void refresh();
}
