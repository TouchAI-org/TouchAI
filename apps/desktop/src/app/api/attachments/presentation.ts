import { tt } from '@/i18n';
import type { AttachmentIndex } from '@/modules/attachments/public';

export type {
    AttachmentSupportStatus,
    Index,
    RegionStroke,
    RegionStrokePoint,
} from '@/modules/attachments/public';
export {
    buildAttachmentPromptMetas,
    createPersistedAttachmentFromData,
    isAttachmentSupported,
    readAttachmentImageDimensions,
    readOriginalImage,
} from '@/modules/attachments/public';
export { convertFileSrc as attachmentPreviewUrl } from '@/platform/files';
export { openAttachmentFiles } from '@/platform/native/dialog';

export function getAttachmentSupportMessage(attachment: AttachmentIndex): string | null {
    if (attachment.supportStatus === 'unsupported-image') return tt('该模型不支持图片');
    if (attachment.supportStatus === 'unsupported-file') return tt('该模型不支持文件');
    return null;
}
