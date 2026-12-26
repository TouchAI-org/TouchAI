// Copyright (c) 2026. 千诚. Licensed under GPL v3

import type {
    ContextCompactionMessagePart,
    SessionPart,
    ToolApprovalInfo,
    ToolCallInfo,
    UserMessagePart,
    WidgetInfo,
} from '@/app/api/agent/history';
import type { PrivacyReviewAnnotation } from '@/app/api/privacy';
import type { MiniappHistoryPart } from '@/types/miniapp/conversation';

/** One normalized conversation part with only the fields needed for rendering. */
export type RenderedMessagePart =
    | (ContextCompactionMessagePart & { key: string })
    | (UserMessagePart & { key: string })
    | (MiniappHistoryPart & { key: string })
    | {
          key: string;
          type: 'image';
          asset?: Extract<SessionPart, { type: 'image' }>['asset'];
          galleryIndex?: number;
          status?: 'queued' | 'generating' | 'error';
          statusText?: string;
      }
    | {
          key: string;
          type: 'reasoning';
          content: string;
          isStreaming: boolean;
          startedAt?: number;
          endedAt?: number;
      }
    | {
          key: string;
          type: 'text';
          content: string;
          privacyAnnotations: PrivacyReviewAnnotation[];
          presentation?: 'plain';
      }
    | {
          key: string;
          type: 'tool_call';
          toolCall: ToolCallInfo;
      }
    | {
          key: string;
          type: 'widget';
          widget: WidgetInfo;
      }
    | {
          key: string;
          type: 'approval';
          approval: ToolApprovalInfo;
      };
