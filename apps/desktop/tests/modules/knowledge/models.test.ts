import { describe, expect, it } from 'vitest';

import {
    formatKnowledgeBytes,
    KNOWLEDGE_MODELS,
    knowledgeModelDownloadUrl,
    knowledgeModelSourceBytes,
    nextKnowledgeModelStatus,
} from '@/modules/knowledge/models';

describe('user picks a local semantic model', () => {
    it('user sees exactly three candidates with user-facing sizes and roles', () => {
        expect(KNOWLEDGE_MODELS).toHaveLength(3);
        expect(KNOWLEDGE_MODELS.map((model) => model.role)).toEqual([
            'default',
            'quality',
            'light',
        ]);
        expect(formatKnowledgeBytes(KNOWLEDGE_MODELS[0]!.bytes)).toBe('207 MB');
        expect(formatKnowledgeBytes(KNOWLEDGE_MODELS[2]!.bytes)).toBe('87 MB');
    });

    it('user can move from download to ready only through verification and indexing', () => {
        let status = nextKnowledgeModelStatus('not-installed', 'download').status;
        expect(status).toBe('downloading');
        status = nextKnowledgeModelStatus(status, 'downloaded').status;
        expect(status).toBe('verifying');
        status = nextKnowledgeModelStatus(status, 'verified').status;
        expect(status).toBe('indexing');
        status = nextKnowledgeModelStatus(status, 'indexed').status;
        expect(status).toBe('ready');
    });

    it('user stays in the current state when an out-of-order event arrives', () => {
        expect(nextKnowledgeModelStatus('not-installed', 'verified')).toEqual({
            status: 'not-installed',
            accepted: false,
        });
        expect(nextKnowledgeModelStatus('ready', 'download')).toEqual({
            status: 'ready',
            accepted: false,
        });
    });

    it('user can recover from a failed download or verification', () => {
        expect(nextKnowledgeModelStatus('downloading', 'fail').status).toBe('failed');
        expect(nextKnowledgeModelStatus('failed', 'download').status).toBe('downloading');
        expect(nextKnowledgeModelStatus('failed', 'remove').status).toBe('not-installed');
    });
});

describe('user downloads a model from a reproducible source', () => {
    it('user gets pinned revisions, exact byte counts and SHA-256 for every file', () => {
        for (const model of KNOWLEDGE_MODELS) {
            expect(model.source.revision).toMatch(/^[a-f0-9]{40}$/u);
            for (const file of model.source.files) {
                expect(file.sha256).toMatch(/^[a-f0-9]{64}$/u);
                expect(knowledgeModelDownloadUrl(model, file)).toBe(
                    `https://huggingface.co/${model.source.repository}/resolve/${model.source.revision}/${file.name}`
                );
            }
            expect(knowledgeModelSourceBytes(model)).toBe(
                model.source.files.reduce((total, file) => total + file.bytes, 0)
            );
        }
        expect(KNOWLEDGE_MODELS.map(knowledgeModelSourceBytes)).toEqual([
            206690052, 408319767, 86551180,
        ]);
    });
});
