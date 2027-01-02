# .github/scripts/windows-properties.ps1
#
# Reads back what Windows shows for a program, a setup or an msi, and fails when
# the Ryu name, the publisher, the version or the Ryu icon is missing. Used by
# windows-properties.yml.
#
#   -VersionFrom  package.json, tauri.conf.json or Cargo.toml with the version
#   -Files        the files to read (wildcards allowed)
#   -Install      setups to install silently, so the installed programs, the
#                 uninstallers and the "Installed apps" entries are read too.
#                 For a throwaway runner only: nothing is uninstalled again.
#
# An icon counts as Ryu's when one of its images is byte for byte an image of an
# .ico file in this checkout (the sources, and the ones the build derived).
# The icon of every exe is also saved to properties/ as a picture.
param(
    [Parameter(Mandatory)] [string] $VersionFrom,
    [Parameter(Mandatory)] [string[]] $Files,
    [string[]] $Install = @()
)
$ErrorActionPreference = 'Stop'
$publisher = 'A Major Pte. Ltd.'
$problems = [System.Collections.Generic.List[string]]::new()
New-Item -ItemType Directory -Force properties | Out-Null

$version = if ($VersionFrom -like '*.toml') {
    [regex]::Match((Get-Content -Raw $VersionFrom), '(?m)^version\s*=\s*"([^"]+)"').Groups[1].Value
} else {
    (Get-Content -Raw $VersionFrom | ConvertFrom-Json).version
}
if (-not $version) { throw "no version in $VersionFrom" }

Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class PeIcons {
    delegate bool EnumProc(IntPtr module, IntPtr type, IntPtr name, IntPtr param);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr LoadLibraryExW(string file, IntPtr h, uint flags);
    [DllImport("kernel32")] static extern bool FreeLibrary(IntPtr module);
    [DllImport("kernel32")] static extern bool EnumResourceNamesW(IntPtr module, IntPtr type, EnumProc callback, IntPtr param);
    [DllImport("kernel32")] static extern IntPtr FindResourceW(IntPtr module, IntPtr name, IntPtr type);
    [DllImport("kernel32")] static extern IntPtr LoadResource(IntPtr module, IntPtr info);
    [DllImport("kernel32")] static extern IntPtr LockResource(IntPtr data);
    [DllImport("kernel32")] static extern uint SizeofResource(IntPtr module, IntPtr info);
    // Every RT_ICON image (resource type 3) of a PE file.
    public static List<byte[]> Images(string file) {
        var images = new List<byte[]>();
        IntPtr module = LoadLibraryExW(file, IntPtr.Zero, 0x22);
        if (module == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
        try {
            EnumResourceNamesW(module, (IntPtr)3, (m, type, name, p) => {
                IntPtr info = FindResourceW(m, name, type);
                var bytes = new byte[SizeofResource(m, info)];
                Marshal.Copy(LockResource(LoadResource(m, info)), bytes, 0, bytes.Length);
                images.Add(bytes);
                return true;
            }, IntPtr.Zero);
        } finally { FreeLibrary(module); }
        return images;
    }
}
'@

function Get-Hash([byte[]] $Bytes) {
    [Convert]::ToHexString([System.Security.Cryptography.SHA256]::HashData($Bytes))
}

# sha256 of every image (and of the whole file) of every .ico here.
$root = (Get-Location).Path
$known = @{}
Get-ChildItem -Recurse -Force -File -Filter *.ico | Where-Object FullName -notmatch '[\\/]node_modules[\\/]' | ForEach-Object {
    $name = $_.FullName.Substring($root.Length + 1).Replace('\', '/')
    $bytes = [IO.File]::ReadAllBytes($_.FullName)
    $known[(Get-Hash $bytes)] = $name
    $count = [BitConverter]::ToUInt16($bytes, 4)
    for ($i = 0; $i -lt $count; $i++) {
        $size = [BitConverter]::ToUInt32($bytes, 6 + 16 * $i + 8)
        $offset = [BitConverter]::ToUInt32($bytes, 6 + 16 * $i + 12)
        $image = [byte[]]::new($size)
        [Array]::Copy($bytes, $offset, $image, 0, $size)
        $key = Get-Hash $image
        if (-not $known.ContainsKey($key)) { $known[$key] = $name }
    }
}

function Write-Record([string] $Name, [System.Collections.Specialized.OrderedDictionary] $Record) {
    Write-Output "=== $Name"
    foreach ($key in $Record.Keys) { Write-Output ('  {0,-16} {1}' -f $key, $Record[$key]) }
}

function Test-Record([string] $Name, [string] $Product, [string] $Company, [string] $Found) {
    if ($Product -notlike 'Ryu*') { $problems.Add("${Name}: product name is '$Product'") }
    if ($Company -ne $publisher) { $problems.Add("${Name}: publisher is '$Company'") }
    if ($Found -ne $version -and $Found -ne "$version.0") { $problems.Add("${Name}: version is '$Found', not $version") }
}

function Read-Exe([string] $Path, [string] $Label) {
    $info = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($Path)
    $icon = $null
    $images = [PeIcons]::Images($Path)
    foreach ($image in $images) {
        $icon = $known[(Get-Hash $image)]
        if ($icon) { break }
    }
    Write-Record $Label ([ordered]@{
        ProductName     = $info.ProductName
        FileDescription = $info.FileDescription
        CompanyName     = $info.CompanyName
        LegalCopyright  = $info.LegalCopyright
        FileVersion     = $info.FileVersion
        ProductVersion  = $info.ProductVersion
        Icon            = $icon ? "$icon ($($images.Count) images)" : "NOT RYU'S ($($images.Count) images)"
    })
    Test-Record $Label "$($info.ProductName)".Trim() "$($info.CompanyName)".Trim() "$($info.FileVersion)".Trim()
    if (-not "$($info.FileDescription)".Trim()) { $problems.Add("${Label}: no description") }
    if (-not "$($info.LegalCopyright)".Trim()) { $problems.Add("${Label}: no copyright") }
    if (-not $icon) { $problems.Add("${Label}: no Ryu icon") }
    $picture = [System.Drawing.Icon]::ExtractAssociatedIcon($Path).ToBitmap()
    $picture.Save((Join-Path $root "properties/$($Label -replace '[^\w.() -]', '_').png"))
}

function Invoke-Com($Object, [string] $Member, [string] $Kind, [object[]] $Arguments) {
    [System.__ComObject].InvokeMember($Member, $Kind, $null, $Object, $Arguments)
}

function Read-Msi([string] $Path, [string] $Label) {
    $installer = New-Object -ComObject WindowsInstaller.Installer
    $database = Invoke-Com $installer 'OpenDatabase' 'InvokeMethod' @($Path, 0)
    $property = @{}
    $view = Invoke-Com $database 'OpenView' 'InvokeMethod' @('SELECT `Property`, `Value` FROM `Property`')
    Invoke-Com $view 'Execute' 'InvokeMethod' $null | Out-Null
    while ($row = Invoke-Com $view 'Fetch' 'InvokeMethod' $null) {
        $property[(Invoke-Com $row 'StringData' 'GetProperty' @(1))] = Invoke-Com $row 'StringData' 'GetProperty' @(2)
    }
    # The icon that "Installed apps" shows is the Icon row ARPPRODUCTICON names.
    # Exporting the table writes every icon as a file. An msi without any icon has
    # no Icon table, and then Export throws.
    $icon = $null
    $folder = (New-Item -ItemType Directory -Force (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid()))).FullName
    try { Invoke-Com $database 'Export' 'InvokeMethod' @('Icon', $folder, 'Icon.idt') | Out-Null } catch { }
    $stream = Get-ChildItem -LiteralPath $folder -Recurse -File | Where-Object BaseName -eq $property['ARPPRODUCTICON'] | Select-Object -First 1
    if ($stream) { $icon = $known[(Get-Hash ([IO.File]::ReadAllBytes($stream.FullName)))] }
    Write-Record $Label ([ordered]@{
        ProductName    = $property['ProductName']
        Manufacturer   = $property['Manufacturer']
        ProductVersion = $property['ProductVersion']
        Icon           = $icon ? $icon : "NOT RYU'S ($($property['ARPPRODUCTICON']))"
    })
    Test-Record $Label $property['ProductName'] $property['Manufacturer'] $property['ProductVersion']
    if (-not $icon) { $problems.Add("${Label}: no Ryu icon") }
}

foreach ($pattern in $Files) {
    $found = @(Get-Item -Path $pattern -ErrorAction SilentlyContinue)
    if (-not $found) { $problems.Add("no file matches $pattern") }
    foreach ($file in $found) {
        if ($file.Extension -eq '.msi') { Read-Msi $file.FullName $file.Name } else { Read-Exe $file.FullName $file.Name }
    }
}

$uninstall = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
foreach ($pattern in $Install) {
    foreach ($setup in @(Get-Item -Path $pattern)) {
        $before = @(Get-ItemProperty $uninstall -ErrorAction SilentlyContinue | ForEach-Object PSPath)
        $process = Start-Process -FilePath $setup.FullName -ArgumentList '/S' -PassThru
        if (-not $process.WaitForExit(300000)) {
            $process.Kill($true)
            $problems.Add("$($setup.Name): the silent install did not finish in 5 minutes")
            continue
        }
        if ($process.ExitCode -ne 0) { $problems.Add("$($setup.Name): the silent install ended with $($process.ExitCode)") }
        $entries = @(Get-ItemProperty $uninstall -ErrorAction SilentlyContinue | Where-Object PSPath -notin $before)
        if (-not $entries) { $problems.Add("$($setup.Name): no entry in Installed apps") }
        foreach ($entry in $entries) {
            Write-Record "Installed apps: $($entry.DisplayName)" ([ordered]@{
                Publisher      = $entry.Publisher
                DisplayVersion = $entry.DisplayVersion
                DisplayIcon    = $entry.DisplayIcon
            })
            Test-Record "Installed apps: $($entry.DisplayName)" $entry.DisplayName $entry.Publisher $entry.DisplayVersion
            if (-not $entry.DisplayIcon) { $problems.Add("Installed apps: $($entry.DisplayName): no icon") }
            $folder = Split-Path ([regex]::Match($entry.UninstallString, '^"?(.+?\.exe)').Groups[1].Value)
            Get-ChildItem -LiteralPath $folder -Filter *.exe | ForEach-Object {
                Read-Exe $_.FullName "installed $($_.Name)"
            }
        }
    }
}

if ($problems.Count) {
    foreach ($problem in $problems) { Write-Output "::error::$problem" }
    exit 1
}
Write-Output "OK: every file above carries the Ryu name and icon, $publisher and version $version."
