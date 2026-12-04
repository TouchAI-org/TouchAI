// Copyright (c) 2026. 千诚. Licensed under GPL v3

export interface KnowledgeModelFile {
    name: string;
    bytes: number;
    sha256: string;
}

export interface KnowledgeModelSource {
    repository: string;
    revision: string;
    files: readonly KnowledgeModelFile[];
}

export interface KnowledgeModelCandidate {
    id: 'embedding-gemma' | 'harrier-0.6b' | 'granite-97m';
    label: string;
    bytes: number;
    license: string;
    role: 'default' | 'quality' | 'light';
    source: KnowledgeModelSource;
}

/** The only three models shown in the first-run picker. */
export const KNOWLEDGE_MODELS: readonly KnowledgeModelCandidate[] = [
    {
        id: 'embedding-gemma',
        label: 'EmbeddingGemma 270M',
        bytes: 207 * 1024 * 1024,
        license: 'Apache-2.0',
        role: 'default',
        source: {
            repository: 'onnx-community/embeddinggemma-2-ONNX',
            revision: 'daa72c51243991dfcaf9f9137d2c573d8f7790c0',
            files: [
                {
                    name: 'onnx/model_q4.onnx',
                    bytes: 490742,
                    sha256: 'f9eeba97acddf139b8ee2ddf04bc30dceafa88de93fadf74d7644e0d61a477a9',
                },
                {
                    name: 'onnx/model_q4.onnx_data',
                    bytes: 174028800,
                    sha256: 'c3975f2d1ab7a1878ae31a7d7a9b7804a827aff3800b60dfceafce21cac3df49',
                },
                {
                    name: 'tokenizer.json',
                    bytes: 32170510,
                    sha256: '4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4',
                },
            ],
        },
    },
    {
        id: 'harrier-0.6b',
        label: 'Harrier 0.6B',
        bytes: 408 * 1024 * 1024,
        license: 'MIT',
        role: 'quality',
        source: {
            repository: 'onnx-community/harrier-oss-v1-0.6b-ONNX',
            revision: 'e4daffa011e666dcd2ff2a3c6c05084090ac314d',
            files: [
                {
                    name: 'onnx/model_q4.onnx',
                    bytes: 389110,
                    sha256: '4a41218d088c2e31fd6a3953d838d08536a27e98cf987796104a9511f9d9a671',
                },
                {
                    name: 'onnx/model_q4.onnx_data',
                    bytes: 398813184,
                    sha256: '5dee6d2aecd2657464eb80e833ce79593a94430c3abca3d0c1f5424f0713e59e',
                },
                {
                    name: 'tokenizer.json',
                    bytes: 9117473,
                    sha256: '2320ebaed2032c36f5c539cb8531d0642a10024e164f1d81ebbe163b259e3ba5',
                },
            ],
        },
    },
    {
        id: 'granite-97m',
        label: 'Granite 97M',
        bytes: 87 * 1024 * 1024,
        license: 'Apache-2.0',
        role: 'light',
        source: {
            repository: 'tooape/granite-embedding-97m-multilingual-r2-GBQ4-ONNX',
            revision: '54db88c5667bd79b4aea24ea6027a7ef45a7bbb5',
            files: [
                {
                    name: 'onnx/model_q4.onnx',
                    bytes: 61249509,
                    sha256: '66a0d68f2a56b5de8592ad5beeebe22cc230beb323f174ff2f353df0d581c35a',
                },
                {
                    name: 'tokenizer.json',
                    bytes: 25301671,
                    sha256: '51947676cae1f991fa51c6b9a24e14ee5460e5f0b9f692f13bb3159829d1592a',
                },
            ],
        },
    },
];

export type KnowledgeModelStatus =
    | 'not-installed'
    | 'downloading'
    | 'verifying'
    | 'indexing'
    | 'ready'
    | 'failed';

export type KnowledgeModelEvent =
    | 'download'
    | 'downloaded'
    | 'verify'
    | 'verified'
    | 'index'
    | 'indexed'
    | 'fail'
    | 'remove';

/** Explicit transitions; an unexpected event keeps the current state and reports why. */
export function nextKnowledgeModelStatus(
    current: KnowledgeModelStatus,
    event: KnowledgeModelEvent
): { status: KnowledgeModelStatus; accepted: boolean } {
    const table: Partial<
        Record<KnowledgeModelStatus, Partial<Record<KnowledgeModelEvent, KnowledgeModelStatus>>>
    > = {
        'not-installed': { download: 'downloading' },
        downloading: { downloaded: 'verifying', fail: 'failed' },
        verifying: { verified: 'indexing', fail: 'failed' },
        indexing: { indexed: 'ready', fail: 'failed' },
        ready: { remove: 'not-installed' },
        failed: { download: 'downloading', remove: 'not-installed' },
    };
    const next = table[current]?.[event];
    return next ? { status: next, accepted: true } : { status: current, accepted: false };
}

export function knowledgeModelDownloadUrl(
    model: KnowledgeModelCandidate,
    file: KnowledgeModelFile
): string {
    return `https://huggingface.co/${model.source.repository}/resolve/${model.source.revision}/${file.name}`;
}

export function knowledgeModelSourceBytes(model: KnowledgeModelCandidate): number {
    return model.source.files.reduce((total, file) => total + file.bytes, 0);
}

export function formatKnowledgeBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 MB';
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${Math.round(bytes / (1024 * 1024))} MB`;
}
