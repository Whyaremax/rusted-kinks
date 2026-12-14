# SPDX-License-Identifier: MPL-2.0
# Run after Build.cmd. The native module creates its own child swapchain.
param([string]$ModulePath = (Join-Path $PSScriptRoot 'kd11.node'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$hostWindow = New-Object System.Windows.Forms.Form
$hostWindow.ShowInTaskbar = $false
$oldHandle, $oldDll = $env:RK_TEST_HWND, $env:RK_TEXTURE_DLL
$node = New-Object System.Diagnostics.Process
try {
    $env:RK_TEST_HWND = $hostWindow.Handle.ToInt64().ToString()
    $env:RK_TEXTURE_DLL = (Resolve-Path -LiteralPath $ModulePath).Path
    $node.StartInfo.FileName = (Get-Command node.exe).Source
    $node.StartInfo.WorkingDirectory = $PSScriptRoot
    $node.StartInfo.Arguments = '--test texture-storage.test.cjs'
    $node.StartInfo.UseShellExecute = $false
    $node.StartInfo.CreateNoWindow = $true
    $node.StartInfo.RedirectStandardOutput = $true
    $node.StartInfo.RedirectStandardError = $true
    $node.StartInfo.StandardOutputEncoding = [Text.Encoding]::UTF8
    $node.StartInfo.StandardErrorEncoding = [Text.Encoding]::UTF8
    $null = $node.Start()
    $stdout = $node.StandardOutput.ReadToEndAsync()
    $stderr = $node.StandardError.ReadToEndAsync()
    $deadline = (Get-Date).AddSeconds(45)
    while (!$node.HasExited -and (Get-Date) -lt $deadline) {
        [System.Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 5
    }
    if (!$node.HasExited) {
        Stop-Process -InputObject $node
        throw 'DX11 texture test timed out.'
    }
    $node.WaitForExit()
    $stdout.Result
    $stderr.Result
    if ($node.ExitCode -ne 0) { throw 'DX11 texture test failed.' }
} finally {
    $node.Dispose()
    $hostWindow.Dispose()
    $env:RK_TEST_HWND, $env:RK_TEXTURE_DLL = $oldHandle, $oldDll
}
