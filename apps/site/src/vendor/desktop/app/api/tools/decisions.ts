// STUB for the website (not from pr-920): type-only stand-in for a desktop module the vendored UI imports types from.
// Field names follow ToolApprovalRequest / ToolApprovalDecisionRequest in apps/desktop/src/modules/tools/contracts.
export interface ToolApprovalDecisionRequest {
    title: string;
    description?: string;
    command?: string;
    riskLabel?: string;
    reason?: string;
    commandLabel?: string;
    approveLabel?: string;
    rejectLabel?: string;
    enterHint?: string;
    escHint?: string;
    keyboardApproveDelayMs?: number;
    callId?: string;
}
