$ErrorActionPreference='Stop'
$t=$null;$e=$null
$a=[System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path 'executor/uia.ps1').Path,[ref]$t,[ref]$e)
if ($e) {throw $e[0]}
foreach ($name in 'Ruta-Pcont','Exigir-Foco') {
  $f=$a.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
  Invoke-Expression $f.Extent.Text
}
$map=@{letra='P:';red='\\host\share'}
if ((Ruta-Pcont '\\HOST\share\folder\Pcont.exe' @($map)) -ne 'P:\folder\Pcont.exe'){throw 'mapping'}
if ((Ruta-Pcont 'G:\Pcont.exe' @()) -ne 'G:\Pcont.exe'){throw 'drive'}
foreach ($path in '\\host\shareX\Pcont.exe','\\host\share\..\Pcont.exe','\\other\share\Pcont.exe') {
  try {Ruta-Pcont $path @($map)} catch {continue}
  throw "unexpected match $path"
}
$ambiguous=$false
try {Ruta-Pcont '\\host\share\Pcont.exe' @($map,$map)} catch {$ambiguous=$true}
if (!$ambiguous){throw 'duplicate'}
Add-Type 'public class W32 {public static System.IntPtr GetForegroundWindow(){return new System.IntPtr(1);}}'
$script:objetivo=[IntPtr]1
Exigir-Foco
$script:objetivo=[IntPtr]2
try {Exigir-Foco} catch {Write-Host 'Drive mapping and keyboard focus OK';exit 0}
throw 'focus'
