import type { ProviderDriver } from './model';
import type { ModelAssetReference } from './operations';

export interface RemoteRefRecord {
    ref: string;
    expiresAt: string | null;
}

export interface RemoteRefWrite extends RemoteRefRecord {
    mimeType: string;
}

/** The bytes and media type a host replays for a stored assistant image. */
export interface AssistantImageProjection {
    data: Uint8Array;
    mediaType: string;
}

export type ModelDiagnostic =
    | {
          kind: 'upload-fallback';
          driver: ProviderDriver;
          statusCode: number | null;
          disabled: boolean;
      }
    | { kind: 'remote-ref-touch-failed'; driver: ProviderDriver }
    | { kind: 'error-classification-failed'; driver: ProviderDriver }
    | {
          kind: 'reasoning-boundary';
          modelId?: string;
          phase: 'start' | 'end' | 'delta';
          length?: number;
      };

/** Each connection receives its own bound cache; no request may select another one. */
export interface ModelsHost {
    fetch: typeof globalThis.fetch;
    /** Authorize replay against this connection, then read its image projection. */
    resolveAssistantImage?(
        asset: ModelAssetReference,
        context: { model: string; signal: AbortSignal }
    ): Promise<AssistantImageProjection>;
    /** Resolve a local path so the model can read an older image on demand. */
    resolveAssistantImagePath?(
        asset: ModelAssetReference,
        context: { signal: AbortSignal }
    ): Promise<string>;
    remoteRefs: {
        read(resourceKey: string): Promise<RemoteRefRecord | null>;
        touch(resourceKey: string): Promise<void>;
        write(resourceKey: string, ref: RemoteRefWrite): Promise<void>;
    };
    diagnostics?(event: ModelDiagnostic): void;
}
