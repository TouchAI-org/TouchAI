param([Parameter(Mandatory = $true)][string]$BackupPath)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($BackupPath)
function Read-Entry($entry) {
    if ($entry.Length -gt 262144) { throw 'The test backup record exceeded its fixture budget.' }
    $reader = New-Object IO.StreamReader($entry.Open(), [Text.Encoding]::UTF8)
    try { return $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
}
try {
    $marker = Read-Entry ($archive.GetEntry('backup.json'))
    if ($marker.kind -ne 'touchai-backup' -or $marker.formatVersion -ne 1) { throw 'The complete backup marker is missing.' }
    $database = $archive.GetEntry('touchai.db')
    if (-not $database -or $database.Length -le 0) { throw 'The conversation database is missing.' }
    $versions = @($archive.Entries | Where-Object { $_.FullName -match '^miniapps/[a-f0-9-]+/revisions/[^/]+/manifest.json$' } | ForEach-Object {
        $manifest = Read-Entry $_
        if ($manifest.id -eq 'local.acceptance-229') { $manifest.version }
    })
    if ('1.0.0' -notin $versions -or '1.1.0' -notin $versions) { throw 'The backup lost a retained tool revision.' }
    $counts = @($archive.Entries | Where-Object { $_.FullName -match '/instances/[^/]+/state.json$' } | ForEach-Object { (Read-Entry $_).value.count })
    if (3 -notin $counts -or 1 -notin $counts) { throw 'The backup lost saved Miniapp state.' }
    $presets = @($archive.Entries | Where-Object { $_.FullName -match '/presets.json$' } | ForEach-Object { (Read-Entry $_).presets })
    if (-not ($presets | Where-Object { $_.fixedBindings.currency -eq 'CNY' -and $_.fixedBindings.termMonths -eq 360 })) { throw 'The saved fixed-parameter preset is missing.' }
    $checkpoints = @($archive.Entries | Where-Object { $_.FullName -match '/checkpoints/initial.json$' })
    $results = @($archive.Entries | Where-Object { $_.FullName -match '/results/[^/]+.json$' })
    if (-not $checkpoints.Length -or -not $results.Length) { throw 'The conversation checkpoint or published result is missing.' }
    @{ complete = $true } | ConvertTo-Json -Compress
} finally { $archive.Dispose() }
