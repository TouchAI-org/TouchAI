// Copyright (c) 2026. 千诚. Licensed under GPL v3

import type {
    ContextCompactionMessagePart,
    TextMessagePart,
    ToolApprovalInfo,
    ToolCallInfo,
    WidgetInfo,
} from '@/app/api/agent/history';
import type { PrivacyReviewAnnotation } from '@/app/api/privacy';

/** One normalized conversation part with only the fields needed for rendering. */
export type RenderedMessagePart =
    | ContextCompactionMessagePart
    | {
          id: string;
          type: 'reasoning';
          content: string;
          isStreaming: boolean;
          startedAt?: number;
          endedAt?: number;
      }
    | {
          id: string;
          type: 'text';
          content: string;
          phase?: TextMessagePart['phase'];
          privacyAnnotations: PrivacyReviewAnnotation[];
      }
    | {
          id: string;
          type: 'tool_call';
          toolCall: ToolCallInfo;
      }
    | {
          id: string;
          type: 'widget';
          widget: WidgetInfo;
      }
    | {
          id: string;
          type: 'approval';
          approval: ToolApprovalInfo;
      };
