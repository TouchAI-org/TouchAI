param(
    [Parameter(Mandatory)][string]$Application,
    [Parameter(Mandatory)][double]$ClientX,
    [Parameter(Mandatory)][double]$ClientY,
    [Parameter(Mandatory)][double]$InsideX,
    [Parameter(Mandatory)][double]$InsideY,
    [Parameter(Mandatory)][double]$Scale
)

$ErrorActionPreference = 'Stop'
$applicationPath = [System.IO.Path]::GetFullPath($Application)
$testProcesses = @(Get-Process | Where-Object { $_.Path -eq $applicationPath })
if ($testProcesses.Count -ne 1) { throw 'Expected one isolated E2E application.' }
if ($Scale -le 0) { throw 'The display scale must be positive.' }

Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using System.Drawing;
public sealed class PassthroughReceiver : Form {
    public int Clicks, Wheels;
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override void WndProc(ref Message message) {
        // The receiver stays behind the pinned app even when it receives a click.
        if (message.Msg == 0x21) { message.Result = new IntPtr(3); return; }
        if (GetMessageExtraInfo().ToInt64() == 0x544149) {
            if (message.Msg == 0x201) Clicks++;
            if (message.Msg == 0x20A) Wheels++;
        }
        base.WndProc(ref message);
    }
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct Mouse {
        public int X, Y; public uint Data, Flags, Time; public UIntPtr Extra;
    }
    [StructLayout(LayoutKind.Explicit)] public struct InputData { [FieldOffset(0)] public Mouse Mouse; }
    [StructLayout(LayoutKind.Sequential)] public struct Input { public uint Type; public InputData Data; }
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hwnd, ref Point point);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr GetMessageExtraInfo();
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint count, Input[] inputs, int size);
    public static void Send(uint flags, uint data) {
        var input = new Input { Type=0, Data=new InputData { Mouse=new Mouse { Flags=flags, Data=data, Extra=(UIntPtr)0x544149 } } };
        if (SendInput(1, new[] { input }, Marshal.SizeOf(typeof(Input))) != 1)
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
    public static void MoveTo(int x, int y) {
        // SetCursorPos only warps the cursor; it does not generate low-level mouse input.
        var input = new Input { Type=0, Data=new InputData { Mouse=new Mouse {
            X=(int)Math.Round((x-GetSystemMetrics(76))*65535.0/(GetSystemMetrics(78)-1)),
            Y=(int)Math.Round((y-GetSystemMetrics(77))*65535.0/(GetSystemMetrics(79)-1)),
            Flags=0xC001, Extra=(UIntPtr)0x544149
        } } };
        if (SendInput(1,new[] { input },Marshal.SizeOf(typeof(Input))) != 1)
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
    public static void Pump(int ms) {
        var end = Environment.TickCount + ms;
        do { Application.DoEvents(); System.Threading.Thread.Sleep(5); } while (Environment.TickCount < end);
    }
}
'@

[PassthroughReceiver]::SetProcessDPIAware() | Out-Null
$target = $testProcesses[0].MainWindowHandle
if ($target -eq [IntPtr]::Zero) { throw 'The E2E main window is unavailable.' }
$origin = [PassthroughReceiver+Point]::new()
$bounds = [PassthroughReceiver+Rect]::new()
$previousPointer = [PassthroughReceiver+Point]::new()
if (-not [PassthroughReceiver]::ClientToScreen($target, [ref]$origin)) { throw 'No client origin.' }
if (-not [PassthroughReceiver]::GetWindowRect($target, [ref]$bounds)) { throw 'No target bounds.' }
if (-not [PassthroughReceiver]::GetCursorPos([ref]$previousPointer)) { throw 'No cursor position.' }
$receiver = [PassthroughReceiver]::new()
$receiver.FormBorderStyle = 'None'
$receiver.ShowInTaskbar = $false
$receiver.StartPosition = 'Manual'
$receiver.Bounds = [System.Drawing.Rectangle]::FromLTRB($bounds.Left, $bounds.Top, $bounds.Right, $bounds.Bottom)
$receiver.BackColor = [System.Drawing.Color]::FromArgb(93, 110, 123)
try {
    $receiver.Show()
    [PassthroughReceiver]::SetWindowPos($receiver.Handle, $target, 0, 0, 0, 0, 0x13) | Out-Null
    [PassthroughReceiver]::SetForegroundWindow($target) | Out-Null
    $point = [PassthroughReceiver+Point]::new()
    $point.X = [int][Math]::Round($origin.X + $ClientX * $Scale)
    $point.Y = [int][Math]::Round($origin.Y + $ClientY * $Scale)
    [PassthroughReceiver]::MoveTo($point.X, $point.Y)
    [PassthroughReceiver]::Pump(100)
    $outsideOwner = [PassthroughReceiver]::GetAncestor([PassthroughReceiver]::WindowFromPoint($point), 2)
    $outsideStyle = [PassthroughReceiver]::GetWindowLong($target, -20)
    if ($outsideOwner -ne $receiver.Handle -and $outsideOwner -ne $target) {
        throw 'Another application covers the owned receiver; refusing to click it.'
    }
    [PassthroughReceiver]::Send(2, 0)
    [PassthroughReceiver]::Send(4, 0)
    [PassthroughReceiver]::Pump(100)
    [PassthroughReceiver]::Send(0x800, 120)
    [PassthroughReceiver]::Pump(100)
    $point.X = [int][Math]::Round($origin.X + $InsideX * $Scale)
    $point.Y = [int][Math]::Round($origin.Y + $InsideY * $Scale)
    [PassthroughReceiver]::MoveTo($point.X, $point.Y)
    [PassthroughReceiver]::Pump(100)
    $insideOwner = [PassthroughReceiver]::GetAncestor([PassthroughReceiver]::WindowFromPoint($point), 2)
    [pscustomobject]@{
        outsideReachesReceiver = ($outsideOwner -eq $receiver.Handle)
        clicks = $receiver.Clicks
        wheels = $receiver.Wheels
        insideReturnsToApp = ($insideOwner -eq $target)
        target = $target.ToInt64()
        insideOwner = $insideOwner.ToInt64()
        receiver = $receiver.Handle.ToInt64()
        visible = [PassthroughReceiver]::IsWindowVisible($target)
        outsideStyle = $outsideStyle
        insideStyle = [PassthroughReceiver]::GetWindowLong($target, -20)
    } | ConvertTo-Json -Compress
} finally {
    $receiver.Close()
    $receiver.Dispose()
    [PassthroughReceiver]::SetForegroundWindow($target) | Out-Null
    [PassthroughReceiver]::MoveTo($previousPointer.X, $previousPointer.Y)
}
