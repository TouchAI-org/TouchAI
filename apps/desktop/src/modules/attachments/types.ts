/*
 * Copyright (c) 2026. Qian Cheng. Licensed under GPL v3
 */

export interface RegionStrokePoint {
    x: number;
    y: number;
}

/**
 * Resolution-independent brush/eraser stroke stored in normalized image coordinates (0..1).
 * Persists cleanly as compact JSON alongside an attachment and rasterizes to a mask on demand.
 */
export interface RegionStroke {
    /** Brush diameter normalized against the image's shorter side. */
    size: number;
    /** When true, subtracts from the painted selection. */
    erase?: boolean;
    points: RegionStrokePoint[];
}

export type AttachmentSupportStatus = 'supported' | 'unsupported-image' | 'unsupported-file';

export const DIRECTORY_MIME_TYPE = 'application/x-directory';

export interface AttachmentIndex {
    id: string;
    attachmentId?: number;
    hash?: string;
    type: 'image' | 'file';
    path: string;
    originPath: string;
    name: string;
    size?: number;
    preview?: string;
    mimeType?: string;
    supportStatus?: AttachmentSupportStatus;
    /**
     * 剪贴板 mixed payload 导入时，附件应插入到纯文本草稿的哪个字符位置。
     */
    draftInsertionOffset?: number;
    /** Vector brush strokes for an image edit selection; persisted in session JSON. */
    regionStrokes?: RegionStroke[];
}
