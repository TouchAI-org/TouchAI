import { SEARCH_PROVIDER_METADATA, type SearchProviderId } from '@/app/api/settings/tools';
import doubaoLogo from '@/assets/logos/models/doubao.png';
import anysearchLogo from '@/assets/logos/providers/anysearch.png';
import braveLogo from '@/assets/logos/providers/brave.svg';
import deepseekLogo from '@/assets/logos/providers/deepseek.png';
import exaLogo from '@/assets/logos/providers/exa.svg';
import firecrawlLogo from '@/assets/logos/providers/firecrawl.svg';
import githubLogo from '@/assets/logos/providers/github.svg';
import grokLogo from '@/assets/logos/providers/grok-search.png';
import keenableLogo from '@/assets/logos/providers/keenable.png';
import openalexLogo from '@/assets/logos/providers/openalex.png';
import qianfanLogo from '@/assets/logos/providers/qianfan.png';
import searxngLogo from '@/assets/logos/providers/searxng.svg';
import scholarLogo from '@/assets/logos/providers/semantic-scholar.png';
import serperLogo from '@/assets/logos/providers/serper.png';
import tavilyLogo from '@/assets/logos/providers/tavily.svg';
import tinyfishLogo from '@/assets/logos/providers/tinyfish.svg';
import wikipediaLogo from '@/assets/logos/providers/wikipedia.png';
import yuanbaoLogo from '@/assets/logos/providers/yuanbao.svg';
import zhihuLogo from '@/assets/logos/providers/zhihu.svg';

export const searchProviderLogos: Partial<Record<SearchProviderId, string>> = {
    anysearch: anysearchLogo,
    brave: braveLogo,
    deepseek: deepseekLogo,
    exa: exaLogo,
    firecrawl: firecrawlLogo,
    github: githubLogo,
    grok: grokLogo,
    keenable: keenableLogo,
    openalex: openalexLogo,
    searxng: searxngLogo,
    semantic_scholar: scholarLogo,
    tavily: tavilyLogo,
    wikipedia: wikipediaLogo,
    yuanbao: yuanbaoLogo,
    zhihu: zhihuLogo,
    doubao: doubaoLogo,
    qianfan: qianfanLogo,
    tinyfish: tinyfishLogo,
    serper: serperLogo,
};

export function searchProviderLogo(name: string): string | undefined {
    const normalized = name.trim().toLocaleLowerCase();
    const provider = Object.values(SEARCH_PROVIDER_METADATA).find(
        (entry) => entry.id === normalized || entry.sourceName.toLocaleLowerCase() === normalized
    );
    return provider ? searchProviderLogos[provider.id] : undefined;
}
