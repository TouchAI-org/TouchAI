param(
    [Parameter(Mandatory = $true)][string]$ApplicationPath,
    [Parameter(Mandatory = $true)][string]$ScreenshotPath,
    [string]$AppName = 'Miniapp acceptance 229',
    [int]$ExpectedCount = 0,
    [string]$ExpectedTheme = '',
    [string]$ExpectedContent = '',
    [string]$ExpectedAdditionalContent = '',
    [string]$SetInput = '',
    [string]$ExpectedInput = '',
    [string]$InputFilePath = '',
    [string]$ExportFilePath = '',
    [string]$DialogTitle = '',
    [string]$SelectedFilePath = '',
    [string]$ConfirmationButton = '',
    [string]$ExpectedPrompt = '',
    [string]$ExpectedModel = '',
    [string]$ForbiddenText = '',
    [string]$ExpectedMode = '',
    [string]$OpenSurface = '',
    [string]$ClickButton = '',
    [string]$ExpectedClickResult = '',
    [switch]$WaitForSurface,
    [switch]$KeepOpen,
    [switch]$SkipIncrement
)

$ErrorActionPreference = 'Stop'
$acceptanceClock = [Diagnostics.Stopwatch]::StartNew()
$acceptanceTrace = [IO.Path]::ChangeExtension($ScreenshotPath, '.timing.jsonl')
function Write-AcceptanceStage([string]$stage) {
    $record = @{stage=$stage; elapsedMs=$acceptanceClock.ElapsedMilliseconds} | ConvertTo-Json -Compress
    [IO.File]::AppendAllText($acceptanceTrace, $record + [Environment]::NewLine)
}
Write-AcceptanceStage 'started'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Write-AcceptanceStage 'assemblies-loaded'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class MiniappAcceptanceDisplay {
    [DllImport("user32.dll")]
    public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")]
    public static extern bool IsChild(IntPtr parent, IntPtr child);
    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr window);
    [DllImport("user32.dll")]
    public static extern bool SetActiveWindow(IntPtr window);
    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("kernel32.dll")]
    public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")]
    public static extern bool AttachThreadInput(uint current, uint target, bool attach);
    [DllImport("user32.dll")]
    public static extern IntPtr SetFocus(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "SendMessageTimeoutW")]
    public static extern IntPtr ReadMessageTimeout(IntPtr window, uint message, UIntPtr wparam, System.Text.StringBuilder text, uint flags, uint timeout, out UIntPtr result);
    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool PostMessage(IntPtr window, uint message, IntPtr wparam, IntPtr lparam);
}
'@
Write-AcceptanceStage 'native-type-ready'
[MiniappAcceptanceDisplay]::SetThreadDpiAwarenessContext([IntPtr](-4)) | Out-Null

function Set-NativeForeground([IntPtr]$windowHandle) {
    if ($windowHandle -eq [IntPtr]::Zero) { return $false }
    $deadline = [DateTime]::UtcNow.AddSeconds(5)
    do {
        $foregroundHandle = [MiniappAcceptanceDisplay]::GetForegroundWindow()
        $foregroundProcessId = [uint32]0
        $foregroundThread = [MiniappAcceptanceDisplay]::GetWindowThreadProcessId($foregroundHandle, [ref]$foregroundProcessId)
        $targetProcessId = [uint32]0
        $targetThread = [MiniappAcceptanceDisplay]::GetWindowThreadProcessId($windowHandle, [ref]$targetProcessId)
        $currentThread = [MiniappAcceptanceDisplay]::GetCurrentThreadId()
        $attachedForeground = $false
        $attachedTarget = $false
        try {
            if ($foregroundThread -and $foregroundThread -ne $currentThread) {
                $attachedForeground = [MiniappAcceptanceDisplay]::AttachThreadInput($currentThread, $foregroundThread, $true)
            }
            if ($targetThread -and $targetThread -ne $currentThread -and $targetThread -ne $foregroundThread) {
                $attachedTarget = [MiniappAcceptanceDisplay]::AttachThreadInput($currentThread, $targetThread, $true)
            }
            [MiniappAcceptanceDisplay]::ShowWindow($windowHandle, 9) | Out-Null
            [MiniappAcceptanceDisplay]::BringWindowToTop($windowHandle) | Out-Null
            [MiniappAcceptanceDisplay]::SetActiveWindow($windowHandle) | Out-Null
            [MiniappAcceptanceDisplay]::SetForegroundWindow($windowHandle) | Out-Null
        } finally {
            if ($attachedTarget) { [MiniappAcceptanceDisplay]::AttachThreadInput($currentThread, $targetThread, $false) | Out-Null }
            if ($attachedForeground) { [MiniappAcceptanceDisplay]::AttachThreadInput($currentThread, $foregroundThread, $false) | Out-Null }
        }
        if ([MiniappAcceptanceDisplay]::GetForegroundWindow() -eq $windowHandle) { return $true }
        Start-Sleep -Milliseconds 100
    } while ([DateTime]::UtcNow -lt $deadline)
    return $false
}

function Find-NamedElement($parent, [string]$name, $scope) {
    $condition = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::NameProperty, $name)
    return $parent.FindFirst($scope, $condition)
}

function Wait-NamedElement($parent, [string]$name, $scope) {
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
        $element = Find-NamedElement $parent $name $scope
        if ($null -ne $element) { return $element }
        Start-Sleep -Milliseconds 100
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Native Miniapp element did not appear: $name"
}

function Find-OwnedDialog([int]$applicationProcessId) {
    $condition = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $applicationProcessId)
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    $dialog = $null
    $dialogCondition = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ClassNameProperty, '#32770')
    do {
        foreach ($candidate in $root.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)) {
            if ($candidate.Current.ClassName -eq '#32770' -and ($nativeTitle -eq '*' -or $candidate.Current.Name -eq $nativeTitle)) { $dialog = $candidate; break }
            foreach ($ownedDialog in $candidate.FindAll([System.Windows.Automation.TreeScope]::Descendants, $dialogCondition)) {
                if ($ownedDialog.Current.ProcessId -eq $applicationProcessId -and ($nativeTitle -eq '*' -or $ownedDialog.Current.Name -eq $nativeTitle)) { $dialog = $ownedDialog; break }
            }
            if ($dialog) { break }
        }
        if ($dialog) { break }
        Start-Sleep -Milliseconds 100
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $dialog) {
        $owned = @($root.FindAll([System.Windows.Automation.TreeScope]::Children, $condition) | ForEach-Object { @{name=$_.Current.Name; class=$_.Current.ClassName} }) | ConvertTo-Json -Compress
        throw ('The owned native dialog did not appear. Owned windows: ' + $owned)
    }
    Write-AcceptanceStage 'dialog-found'
    return $dialog
}

function Complete-ConfirmationDialog([int]$applicationProcessId) {
    if (-not $ExpectedPrompt -or -not $ExpectedModel) { throw 'Confirmation requires the exact fixture prompt and model.' }
    $dialog = Find-OwnedDialog $applicationProcessId
    try {
        $content = (@($dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name }) -join "`n")
        if (-not $content.Contains($ExpectedPrompt) -or -not $content.Contains($ExpectedModel)) { throw 'The confirmation did not show the expected prompt and model.' }
        if ($ForbiddenText -and $content.Contains($ForbiddenText)) { throw 'The confirmation exposed the provider credential.' }
        Save-ElementScreenshot $dialog $ScreenshotPath
        $button = Wait-NamedElement $dialog $ConfirmationButton ([System.Windows.Automation.TreeScope]::Descendants)
        if ($button.Current.ControlType -ne [System.Windows.Automation.ControlType]::Button -and $button.Current.ClassName -notin @('Button', 'CCPushButton')) {
            $shape = @{ class=$button.Current.ClassName; type=$button.Current.ControlType.ProgrammaticName; id=$button.Current.AutomationId; patterns=@($button.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }) } | ConvertTo-Json -Compress
            throw ('The confirmation action is not a native button: ' + $shape)
        }
        $dialogHandle = [IntPtr]$dialog.Current.NativeWindowHandle
        $invoke = $null
        if ($button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
            $invoke.Invoke()
        } elseif ($button.Current.ClassName -eq 'CCPushButton') {
            # Windows TaskDialog may expose command buttons without UIA patterns.
            # Exercise its real keyboard behavior after checking focus/ownership.
            if ($button.Current.ProcessId -ne $applicationProcessId -or -not $button.Current.IsEnabled) { throw 'The confirmation control is unavailable or foreign.' }
            if (-not (Set-NativeForeground $dialogHandle)) { throw 'The owned confirmation did not receive foreground input.' }
            if ($ConfirmationButton -eq 'Cancel') {
                [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
            } else {
                $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
                if ($focused.Current.Name -ne $ConfirmationButton -or $focused.Current.ProcessId -ne $applicationProcessId) { $button.SetFocus() }
                $deadline = [DateTime]::UtcNow.AddSeconds(5)
                do {
                    $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
                    $focusedCorrectly = $focused.Current.Name -eq $ConfirmationButton -and $focused.Current.ProcessId -eq $applicationProcessId -and (($focused.GetRuntimeId() -join ',') -eq ($button.GetRuntimeId() -join ','))
                    if ($focusedCorrectly) { break }
                    Start-Sleep -Milliseconds 100
                } while ([DateTime]::UtcNow -lt $deadline)
                if (-not $focusedCorrectly) { throw 'The expected confirmation button did not receive keyboard focus.' }
                [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
            }
        } else {
            $buttonHandle = Assert-DialogControl $dialog $button $applicationProcessId
            if (-not [MiniappAcceptanceDisplay]::PostMessage($buttonHandle, 0x00f5, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'The confirmation button could not be activated.' }
        }
        $deadline = [DateTime]::UtcNow.AddSeconds(10)
        while ([MiniappAcceptanceDisplay]::IsWindow($dialogHandle) -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 100 }
        if ([MiniappAcceptanceDisplay]::IsWindow($dialogHandle)) { throw 'The confirmation remained open after its action.' }
    } catch {
        Save-ElementScreenshot $dialog ($ScreenshotPath -replace '\.png$', '-failure.png')
        $dialog.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close()
        throw
    }
}

function Find-DialogAcceptButton($dialog, [int]$applicationProcessId) {
    # Explorer list items can also have ID 1 and an Invoke pattern.
    $idCondition = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1')
    $classCondition = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Button')
    $condition = New-Object System.Windows.Automation.AndCondition($idCondition, $classCondition)
    $button = $dialog.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
    if (-not $button -or -not $button.Current.IsEnabled) {
        $controls = @($dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, $idCondition) | ForEach-Object {
            @{ name=$_.Current.Name; class=$_.Current.ClassName; type=$_.Current.ControlType.ProgrammaticName; enabled=$_.Current.IsEnabled }
        }) | ConvertTo-Json -Compress
        throw ('The native dialog accept button is unavailable. Matching IDs: ' + $controls)
    }
    Assert-DialogControl $dialog $button $applicationProcessId | Out-Null
    return $button
}

function Complete-FileDialog([int]$applicationProcessId, [string]$selectedPath) {
    $dialog = Find-OwnedDialog $applicationProcessId
    try {
        $openFilenameCondition = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1148')
        $saveFilenameCondition = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::AutomationIdProperty, 'FileNameControlHost')
        $filenameCondition = New-Object System.Windows.Automation.OrCondition($openFilenameCondition, $saveFilenameCondition)
        $filenameValue = $null
        $filenameEdit = $null
        $deadline = [DateTime]::UtcNow.AddSeconds(10)
        do {
            $filename = $dialog.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $filenameCondition)
            if ($filename) {
                foreach ($candidate in $filename.FindAll([System.Windows.Automation.TreeScope]::Subtree, [System.Windows.Automation.Condition]::TrueCondition)) {
                    if ($candidate.Current.IsEnabled -and $candidate.Current.ClassName -eq 'Edit' -and $candidate.Current.AutomationId -in @('1148', '1001')) {
                        $filenameEdit = $candidate
                    }
                    $valuePattern = $null
                    if ($candidate.Current.IsEnabled -and $candidate.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valuePattern) -and -not $valuePattern.Current.IsReadOnly) {
                        $filenameValue = $valuePattern
                        break
                    }
                }
            }
            if ($filenameValue -or $filenameEdit) { break }
            Start-Sleep -Milliseconds 100
        } while ([DateTime]::UtcNow -lt $deadline)
        if (-not $filenameValue -and -not $filenameEdit) {
            $controls = @($dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) | Select-Object -First 80 | ForEach-Object {
                @{ id=$_.Current.AutomationId; class=$_.Current.ClassName; type=$_.Current.ControlType.ProgrammaticName; patterns=@($_.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }) }
            }) | ConvertTo-Json -Depth 4 -Compress
            throw ('The native file name input is unavailable. Control structure: ' + $controls)
        }
        if ($filenameValue) {
            # Quoting selects the exact file instead of Explorer's prefix completion.
            $exactPath = '"' + $selectedPath + '"'
            $filenameValue.SetValue($exactPath)
            $deadline = [DateTime]::UtcNow.AddSeconds(5)
            while ($filenameValue.Current.Value -ne $exactPath -and [DateTime]::UtcNow -lt $deadline) {
                Start-Sleep -Milliseconds 100
            }
            if ($filenameValue.Current.Value -ne $exactPath) { throw 'The native file input did not retain the exact selected path.' }
        } else {
            # Some Windows hosts omit UIA patterns for standard dialog controls.
            # Use their native handles only after verifying exact dialog ownership.
            $editHandle = Assert-DialogControl $dialog $filenameEdit $applicationProcessId
            $dialogHandle = [IntPtr]$dialog.Current.NativeWindowHandle
            if (-not (Set-NativeForeground $dialogHandle)) { throw 'The owned file dialog did not receive foreground input.' }
            $selectedDirectory = [IO.Path]::GetDirectoryName($selectedPath)
            $escapedDirectory = [regex]::Replace($selectedDirectory, '[+^%~(){}\[\]]', { param($match) '{' + $match.Value + '}' })
            [System.Windows.Forms.SendKeys]::SendWait('%d')
            [System.Windows.Forms.SendKeys]::SendWait($escapedDirectory + '{ENTER}')
            $deadline = [DateTime]::UtcNow.AddSeconds(10)
            $folderName = [IO.Path]::GetFileName($selectedDirectory)
            do {
                try {
                    $dialog = [System.Windows.Automation.AutomationElement]::FromHandle($dialogHandle)
                    $arrived = @($dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.ClassName -ne 'Edit' -and ([string]$_.Current.Name).Contains($folderName) }).Length -gt 0
                } catch [System.Windows.Automation.ElementNotAvailableException] {
                    # Explorer replaces its accessibility children during navigation.
                    $arrived = $false
                }
                if ($arrived) { break }
                Start-Sleep -Milliseconds 100
            } while ([DateTime]::UtcNow -lt $deadline)
            if (-not $arrived) { throw 'The native file dialog did not navigate to the isolated fixture directory.' }
            $selectedName = '"' + [IO.Path]::GetFileName($selectedPath) + '"'
            $result = [UIntPtr]::Zero
            $controlProcessId = [uint32]0
            $targetThread = [MiniappAcceptanceDisplay]::GetWindowThreadProcessId($editHandle, [ref]$controlProcessId)
            $currentThread = [MiniappAcceptanceDisplay]::GetCurrentThreadId()
            if (-not [MiniappAcceptanceDisplay]::AttachThreadInput($currentThread, $targetThread, $true)) { throw 'The native file input could not receive keyboard focus.' }
            try { [MiniappAcceptanceDisplay]::SetFocus($editHandle) | Out-Null }
            finally { [MiniappAcceptanceDisplay]::AttachThreadInput($currentThread, $targetThread, $false) | Out-Null }
            if ([IntPtr][System.Windows.Automation.AutomationElement]::FocusedElement.Current.NativeWindowHandle -ne $editHandle) {
                throw 'The owned file name edit did not receive keyboard focus.'
            }
            [System.Windows.Forms.SendKeys]::SendWait('^a')
            $escapedName = [regex]::Replace($selectedName, '[+^%~(){}\[\]]', { param($match) '{' + $match.Value + '}' })
            [System.Windows.Forms.SendKeys]::SendWait($escapedName)
            $actual = New-Object System.Text.StringBuilder(32768)
            # SendInput completes before another process drains its keyboard queue.
            $deadline = [DateTime]::UtcNow.AddSeconds(5)
            do {
                $actual.Clear() | Out-Null
                [MiniappAcceptanceDisplay]::ReadMessageTimeout($editHandle, 0x000d, [UIntPtr]::new([uint32]$actual.Capacity), $actual, 2, 3000, [ref]$result) | Out-Null
                if ($actual.ToString() -eq $selectedName) { break }
                Start-Sleep -Milliseconds 100
            } while ([DateTime]::UtcNow -lt $deadline)
            if ($actual.ToString() -ne $selectedName) { throw 'The native file name input did not retain the selected name.' }
        }
        $dialogHandle = [IntPtr]$dialog.Current.NativeWindowHandle
        if (-not (Set-NativeForeground $dialogHandle)) { throw 'The owned file dialog did not receive foreground input.' }
        $accept = Find-DialogAcceptButton $dialog $applicationProcessId
        $acceptShape = @{
            selectedFile = [IO.Path]::GetFileName($selectedPath)
            filename = if ($filenameValue) { $filenameValue.Current.Value } else { $actual.ToString() }
            name = $accept.Current.Name
            id = $accept.Current.AutomationId
            class = $accept.Current.ClassName
            type = $accept.Current.ControlType.ProgrammaticName
            patterns = @($accept.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName })
        }
        [IO.File]::WriteAllText([IO.Path]::ChangeExtension($ScreenshotPath, '.dialog.json'), ($acceptShape | ConvertTo-Json -Depth 4))
        $invoke = $null
        if ($accept.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
            $invoke.Invoke()
        } else {
            if ($accept.Current.ClassName -ne 'Button') { throw 'The file dialog accept control is not a native button.' }
            $acceptHandle = Assert-DialogControl $dialog $accept $applicationProcessId
            if ([MiniappAcceptanceDisplay]::GetForegroundWindow() -ne $dialogHandle) { throw 'The owned file dialog lost foreground input.' }
            if (-not [MiniappAcceptanceDisplay]::PostMessage($acceptHandle, 0x00f5, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'The native file dialog accept action failed.' }
        }
        $deadline = [DateTime]::UtcNow.AddSeconds(10)
        while ([MiniappAcceptanceDisplay]::IsWindow($dialogHandle) -and [DateTime]::UtcNow -lt $deadline) {
            Start-Sleep -Milliseconds 100
        }
        if ([MiniappAcceptanceDisplay]::IsWindow($dialogHandle)) { throw 'The native file dialog remained open after acceptance.' }
    } catch {
        Save-ElementScreenshot $dialog ($ScreenshotPath -replace '\.png$', '-dialog-failure.png')
        $dialog.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close()
        throw
    }
}

function Assert-DialogControl($dialog, $control, [int]$applicationProcessId) {
    $handle = [IntPtr]$control.Current.NativeWindowHandle
    $dialogHandle = [IntPtr]$dialog.Current.NativeWindowHandle
    $controlProcessId = [uint32]0
    [MiniappAcceptanceDisplay]::GetWindowThreadProcessId($handle, [ref]$controlProcessId) | Out-Null
    if ($handle -eq [IntPtr]::Zero -or $controlProcessId -ne $applicationProcessId -or -not [MiniappAcceptanceDisplay]::IsChild($dialogHandle, $handle)) {
        throw 'The native file control does not belong to the expected application dialog.'
    }
    return $handle
}

function Save-ElementScreenshot($element, [string]$path) {
    $bounds = $element.Current.BoundingRectangle
    $bitmap = New-Object System.Drawing.Bitmap([int]$bounds.Width, [int]$bounds.Height)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.CopyFromScreen([int]$bounds.X, [int]$bounds.Y, 0, 0, $bitmap.Size)
        $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
        $graphics.Dispose()
        $bitmap.Dispose()
    }
}

$nativeTitle = 'TouchAI ' + [char]0x00b7 + ' ' + $appName
$root = [System.Windows.Automation.AutomationElement]::RootElement
Write-AcceptanceStage 'automation-ready'
if ($DialogTitle) {
    $nativeTitle = $DialogTitle
    $applications = @(Get-Process | Where-Object { $_.Path -and [IO.Path]::GetFullPath($_.Path) -eq [IO.Path]::GetFullPath($ApplicationPath) })
    if ($applications.Length -ne 1) { throw 'The test binary must have exactly one running application process.' }
    Write-AcceptanceStage 'process-identified'
    if ($ConfirmationButton) {
        Complete-ConfirmationDialog $applications[0].Id
    } else {
        if (-not $SelectedFilePath) { throw 'The file dialog fixture path is required.' }
        Complete-FileDialog $applications[0].Id $SelectedFilePath
    }
    Write-AcceptanceStage 'dialog-completed'
    @{ completed = $true } | ConvertTo-Json -Compress
    exit 0
}
$window = Wait-NamedElement $root $nativeTitle ([System.Windows.Automation.TreeScope]::Children)
Write-AcceptanceStage 'window-found'
if ($ExpectedMode) {
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    $condition = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::NameProperty, $nativeTitle)
    do {
        $window = $null
        foreach ($candidate in $root.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)) {
            $candidatePath = (Get-Process -Id $candidate.Current.ProcessId).Path
            if ([IO.Path]::GetFullPath($candidatePath) -eq [IO.Path]::GetFullPath($ApplicationPath) -and
                (Find-NamedElement $candidate ('Mode ' + $ExpectedMode) ([System.Windows.Automation.TreeScope]::Descendants))) {
                $window = $candidate
                break
            }
        }
        if ($window) { break }
        Start-Sleep -Milliseconds 100
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $window) { throw 'The requested native Miniapp surface did not appear.' }
}
$actualPath = (Get-Process -Id $window.Current.ProcessId).Path
if ([IO.Path]::GetFullPath($actualPath) -ne [IO.Path]::GetFullPath($ApplicationPath)) {
    throw 'The native Miniapp window belongs to a different application binary.'
}

$descendants = [System.Windows.Automation.TreeScope]::Descendants
try {
    $heading = $appName + ' ' + [char]0x00b7 + ' ' + [char]0x4e2d + [char]0x6587
    Wait-NamedElement $window $heading $descendants | Out-Null
    Wait-NamedElement $window "Saved $ExpectedCount" $descendants | Out-Null
    if ($ExpectedTheme) { Wait-NamedElement $window $ExpectedTheme $descendants | Out-Null }
    if ($ExpectedContent) { Wait-NamedElement $window $ExpectedContent $descendants | Out-Null }
    if ($ExpectedAdditionalContent) { Wait-NamedElement $window $ExpectedAdditionalContent $descendants | Out-Null }
    Write-AcceptanceStage 'content-checked'
    if ($SetInput -or $ExpectedInput) {
        $fieldElement = Wait-NamedElement $window 'Retained input' $descendants
        $value = $fieldElement.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        if ($SetInput) { $value.SetValue($SetInput) }
        if ($ExpectedInput -and $value.Current.Value -ne $ExpectedInput) { throw 'Theme change replaced the current form state.' }
    }
    $nextCount = $ExpectedCount
    if (-not $SkipIncrement) {
        $button = Wait-NamedElement $window 'Save count' $descendants
        $invoke = $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
        $invoke.Invoke()
        $nextCount++
    }
    Wait-NamedElement $window "Saved $nextCount" $descendants | Out-Null
    if ($OpenSurface) {
        $open = Wait-NamedElement $window ('Open ' + $OpenSurface) $descendants
        $open.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        if ($WaitForSurface) { Wait-NamedElement $window ('Opened ' + $OpenSurface) $descendants | Out-Null }
    }
    if ($ClickButton) {
        $action = Wait-NamedElement $window $ClickButton $descendants
        $action.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        if ($ExpectedClickResult) { Wait-NamedElement $window $ExpectedClickResult $descendants | Out-Null }
    }
    if ($InputFilePath) {
        $read = Wait-NamedElement $window 'Read selected file' $descendants
        $read.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        Complete-FileDialog $window.Current.ProcessId $InputFilePath
        $expectedFileText = [IO.File]::ReadAllText($InputFilePath, [Text.Encoding]::UTF8)
        Wait-NamedElement $window ('Read ' + $expectedFileText) $descendants | Out-Null
    }
    if ($ExportFilePath) {
        if (Test-Path -LiteralPath $ExportFilePath) { throw 'The test export target already exists.' }
        $export = Wait-NamedElement $window 'Export file' $descendants
        $export.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        Complete-FileDialog $window.Current.ProcessId $ExportFilePath
        Wait-NamedElement $window 'Exported' $descendants | Out-Null
    }

    Save-ElementScreenshot $window $ScreenshotPath
    Write-AcceptanceStage 'completed'
    @{ saved = $nextCount; utf8 = $true } | ConvertTo-Json -Compress
} catch {
    Save-ElementScreenshot $window ($ScreenshotPath -replace '\.png$', '-failure.png')
    throw
} finally {
    if (-not $KeepOpen) {
        $close = $window.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern)
        $close.Close()
    }
}
