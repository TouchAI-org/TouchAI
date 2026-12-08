import type { ModelAssetReference } from '@touchai/models/contracts';

import type { StoredContextAttachment } from './contextRead';

export function storedAssistantAssets(rows: readonly StoredContextAttachment[]) {
    const byOrder = new Map<number, ModelAssetReference>();
    for (const row of rows) {
        if (
            row.tool_call_id ||
            row.type !== 'image' ||
            !row.mime_type ||
            row.size === null ||
            !/^[a-f0-9]{64}$/.test(row.hash) ||
            !/^image-[a-f0-9-]{36}\.(png|jpg|webp|gif)$/.test(row.origin_path)
        )
            continue;
        byOrder.set(row.sort_order, {
            key: `${row.id}:${row.hash}`,
            mediaType: row.mime_type,
            name: row.origin_path,
            size: row.size,
        });
    }
    return byOrder;
}
