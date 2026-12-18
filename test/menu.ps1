# Test in Windows PowerShell 5.1 using an actual Win32 menu on a disposable form.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$path = (Resolve-Path 'executor/uia.ps1').Path
$t=$null; $errors=$null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($path,[ref]$t,[ref]$errors)
if ($errors) {throw $errors[0]}
$src = [IO.File]::ReadAllText($path)
Add-Type -TypeDefinition ([regex]::Match($src,'(?s)Add-Type @"\s*(.*?)\s*"@').Groups[1].Value)
$fn = $ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Controles-Visibles'},$true)
Invoke-Expression $fn.Extent.Text
function Leer-Texto-Imagen { @() }
$form=New-Object System.Windows.Forms.Form
try {
  $form.Menu = New-Object System.Windows.Forms.MainMenu
  $null=$form.Menu.MenuItems.Add('&Ficheros')
  $null=$form.Menu.MenuItems.Add('&Utilidades')
  $form.Show()
  [System.Windows.Forms.Application]::DoEvents()
  $mon=[System.Windows.Forms.Screen]::FromHandle($form.Handle).Bounds
  $items=@(Controles-Visibles $form.Handle $mon 1.0 $mon)
  if ($items.Count -ne 2 -or $items[1].texto -ne 'Utilidades' -or $items[1].x -le $items[0].x) {throw 'Win32 menu labels/positions failed'}
  Write-Output 'Win32 menu labels/positions OK'
} finally { $form.Dispose() }
