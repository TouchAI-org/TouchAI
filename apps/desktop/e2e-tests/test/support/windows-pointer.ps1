param(
    [Parameter(Mandatory)][string]$Application,
    [Parameter(Mandatory)][double]$ClientX,
    [Parameter(Mandatory)][double]$ClientY,
    [Parameter(Mandatory)][double]$Distance,
    [Parameter(Mandatory)][double]$Scale,
    [string]$WindowTitle
)

$ErrorActionPreference = 'Stop'
$applicationPath = [System.IO.Path]::GetFullPath($Application)
$testProcesses = @(Get-Process | Where-Object { $_.Path -eq $applicationPath })
if ($testProcesses.Count -ne 1) { throw 'Expected exactly one process for the requested E2E application.' }
if ($Scale -le 0) { throw 'The display scale must be positive.' }

# WebDriver's virtual pointer loses capture when WebView2 resizes its native host.
# Use the Windows input boundary for this native-window gesture.
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class TouchAITestPointer {
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] public struct Mouse {
        public int X, Y;
        public uint Data, Flags, Time;
        public UIntPtr Extra;
    }
    [StructLayout(LayoutKind.Explicit)] public struct InputData {
        [FieldOffset(0)] public Mouse Mouse;
    }
    [StructLayout(LayoutKind.Sequential)] public struct Input {
        public uint Type;
        public InputData Data;
    }
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr window, ref Point point);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsCallback callback, IntPtr parameter);
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowTextLength(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr window, System.Text.StringBuilder text, int maximumLength);
    [DllImport("user32.dll", SetLastError = true)]
    public static extern uint SendInput(uint count, Input[] inputs, int size);
    public delegate bool EnumWindowsCallback(IntPtr window, IntPtr parameter);

    public static IntPtr FindProcessWindow(uint processId, string windowTitle) {
        IntPtr match = IntPtr.Zero;
        EnumWindows((window, parameter) => {
            uint windowProcessId;
            GetWindowThreadProcessId(window, out windowProcessId);
            if (windowProcessId != processId || !IsWindowVisible(window)) return true;

            int length = GetWindowTextLength(window);
            if (length == 0) return true;
            var text = new System.Text.StringBuilder(length + 1);
            GetWindowText(window, text, text.Capacity);
            if (string.Equals(text.ToString(), windowTitle, StringComparison.Ordinal)) match = window;
            return match == IntPtr.Zero;
        }, IntPtr.Zero);
        return match;
    }

    public static void Button(uint flags) {
        var input = new Input { Type = 0, Data = new InputData { Mouse = new Mouse { Flags = flags } } };
        if (SendInput(1, new[] { input }, Marshal.SizeOf(typeof(Input))) != 1)
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
}
'@

[TouchAITestPointer]::SetProcessDPIAware() | Out-Null
$testWindow = if ($WindowTitle) {
    [TouchAITestPointer]::FindProcessWindow([uint32]$testProcesses[0].Id, $WindowTitle)
} else {
    $testProcesses[0].MainWindowHandle
}
if ($testWindow -eq [IntPtr]::Zero) {
    if ($WindowTitle) { throw "Could not find the requested E2E window: $WindowTitle" }
    throw 'The E2E application has no main window.'
}
$testWindowProcessId = [uint32]0
[TouchAITestPointer]::GetWindowThreadProcessId($testWindow, [ref]$testWindowProcessId) | Out-Null
if ($testWindowProcessId -ne [uint32]$testProcesses[0].Id) {
    throw 'The requested E2E window does not belong to the test application.'
}
[TouchAITestPointer]::SetForegroundWindow($testWindow) | Out-Null
if ([TouchAITestPointer]::GetForegroundWindow() -ne $testWindow) {
    throw 'The E2E application could not receive foreground input.'
}
$clientOrigin = [TouchAITestPointer+Point]::new()
if (-not [TouchAITestPointer]::ClientToScreen($testWindow, [ref]$clientOrigin)) {
    throw 'The E2E client origin is unavailable.'
}
$previousPointer = [TouchAITestPointer+Point]::new()
if (-not [TouchAITestPointer]::GetCursorPos([ref]$previousPointer)) {
    throw 'The current pointer position is unavailable.'
}
$startX = [int][Math]::Round($clientOrigin.X + $ClientX * $Scale)
$startY = [int][Math]::Round($clientOrigin.Y + $ClientY * $Scale)
try {
    if (-not [TouchAITestPointer]::SetCursorPos($startX, $startY)) { throw 'Could not position the pointer.' }
    [TouchAITestPointer]::Button(2)
    for ($step = 1; $step -le 8; $step++) {
        $nextX = [int][Math]::Round($startX + $Distance * $Scale * $step / 8)
        if (-not [TouchAITestPointer]::SetCursorPos($nextX, $startY)) { throw 'Could not move the pointer.' }
        Start-Sleep -Milliseconds 32
    }
} finally {
    try {
        [TouchAITestPointer]::Button(4)
    } finally {
        if (-not [TouchAITestPointer]::SetCursorPos($previousPointer.X, $previousPointer.Y)) {
            throw 'Could not restore the pointer position.'
        }
    }
}
