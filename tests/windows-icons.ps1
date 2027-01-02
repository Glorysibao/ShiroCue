param(
 [Parameter(Mandatory=$true)][string]$Exe,
 [Parameter(Mandatory=$true)][string]$Out
)
$ErrorActionPreference = 'Stop'
$bin = (Resolve-Path -LiteralPath $Exe).Path
$folder = [IO.Directory]::CreateDirectory($Out).FullName
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class IconProbe {
 [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
 public static extern uint PrivateExtractIcons(string exe, int index, int x, int y, IntPtr[] icons,uint[] ids,uint count,uint flags);
 [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr hIcon);
}
'@
foreach($px in @(16,20,24,28,32,40,48,56,64,80,96,128,256)){
  $handles = [IntPtr[]]::new(1)
  $ids=[uint32[]]::new(1)
  $count = [IconProbe]::PrivateExtractIcons($bin,0,$px,$px,$handles,$ids,1,0)
  if($count -ne 1 -or $handles[0] -eq [IntPtr]::Zero){throw "No icon for size $px"}
  try{
    $icon = [Drawing.Icon]::FromHandle($handles[0])
    $bmp=$icon.ToBitmap()
    if($bmp.Width -ne $px -or $bmp.Height -ne $px){throw "Wrong dimensions for $px"}
    $bmp.Save((Join-Path $folder ("win-"+$px+".png")),[Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    $icon.Dispose()
    Write-Output ("Win32 {0,3} x {0,-3} resource {1}" -f $px,$ids[0])
  }finally{[void][IconProbe]::DestroyIcon($handles[0])}
}

