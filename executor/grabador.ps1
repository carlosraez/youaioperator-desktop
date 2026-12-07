# ═══════════════════════════════════════════════════════════════════════════
# YouAI Operator — GRABADOR DE RECETAS (Windows)
# Mientras el usuario enseña una tarea, apunta cada clic (en qué ventana y sobre qué elemento),
# lo que escribe en cada campo y las teclas especiales. Así la tarea se puede repetir igual, paso a paso.
# Una línea JSON por evento. Para terminar, main.js crea el fichero de parada.
# ═══════════════════════════════════════════════════════════════════════════
param([string]$Parada = "", [string]$PropiaVentana = "0")
$ErrorActionPreference = "SilentlyContinue"
$utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $utf8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class G {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public static string Titulo(IntPtr h) { var sb = new StringBuilder(300); GetWindowText(h, sb, 300); return sb.ToString(); }
}
"@
[G]::SetProcessDPIAware() | Out-Null
$AE = [System.Windows.Automation.AutomationElement]
$propia = [IntPtr]([int64]$PropiaVentana)
$t0 = [DateTime]::Now

function Emitir($o) {
  $o.seg = [math]::Round(([DateTime]::Now - $t0).TotalSeconds, 1)
  [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4)); [Console]::Out.Flush()
}
function Valor($e) {
  try { $p = $null; if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { return [string]$p.Current.Value } } catch {}
  return $null
}
# Campo con el foco y el valor que tenía al entrar: al salir, si cambió, es lo que el usuario escribió
$foco = $null; $focoValor = $null; $focoNombre = ""; $focoVentana = ""
function Soltar-Texto {
  if ($null -eq $script:foco) { return }
  try {
    if ($script:foco.Current.IsPassword) { $script:foco = $null; return }
    $v = Valor $script:foco
    if ($null -ne $v -and $v -ne $script:focoValor) {
      Emitir @{ tipo = "escribir"; elemento = $script:focoNombre; ventana = $script:focoVentana; texto = $v; antes = $script:focoValor }
      $script:focoValor = $v
    }
  } catch {}
}
function Mirar-Foco {
  try {
    $e = $AE::FocusedElement
    if ($null -eq $e) { return }
    if ($null -ne $script:foco -and [System.Windows.Automation.Automation]::Compare($e, $script:foco)) { return }
    Soltar-Texto
    $script:foco = $e
    $script:focoValor = Valor $e
    $script:focoNombre = ([string]$e.Current.Name).Trim()
    $script:focoVentana = [G]::Titulo([G]::GetForegroundWindow())
  } catch {}
}

$TECLAS = @{ 0x0D = "Enter"; 0x09 = "Tab"; 0x1B = "Escape"; 0x2E = "Supr"; 0x21 = "PageUp"; 0x22 = "PageDown"; 0x26 = "Up"; 0x28 = "Down"; 0x25 = "Left"; 0x27 = "Right"; 0x24 = "Home"; 0x23 = "End" }
for ($f = 1; $f -le 12; $f++) { $TECLAS[0x6F + $f] = "F$f" }
$antes = @{}
$ultClic = $null
$tick = 0
while ($true) {
  if ($Parada -and (Test-Path $Parada)) { Soltar-Texto; Emitir @{ tipo = "fin" }; break }
  Start-Sleep -Milliseconds 25
  $tick++
  if ($tick % 12 -eq 0) { Mirar-Foco }
  $ctrl = ([G]::GetAsyncKeyState(0x11) -band 0x8000) -ne 0
  $alt = ([G]::GetAsyncKeyState(0x12) -band 0x8000) -ne 0
  $shift = ([G]::GetAsyncKeyState(0x10) -band 0x8000) -ne 0
  # Clics (izquierdo y derecho)
  foreach ($b in @(0x01, 0x02)) {
    $abajo = ([G]::GetAsyncKeyState($b) -band 0x8000) -ne 0
    if ($abajo -and -not $antes[$b]) {
      $p = New-Object G+POINT; [G]::GetCursorPos([ref]$p) | Out-Null
      $h = [G]::GetAncestor([G]::WindowFromPoint($p), 2)
      if ($h -ne $propia -and $h -ne [IntPtr]::Zero) {
        Soltar-Texto
        $rc = New-Object G+RECT; [G]::GetWindowRect($h, [ref]$rc) | Out-Null
        $w = [math]::Max(1, $rc.Right - $rc.Left); $al = [math]::Max(1, $rc.Bottom - $rc.Top)
        $nombre = ""; $tipo = ""; $idAuto = ""
        try {
          $e = $AE::FromPoint((New-Object System.Windows.Point $p.X, $p.Y))
          $nombre = ([string]$e.Current.Name).Trim(); $tipo = $e.Current.ControlType.ProgrammaticName -replace '^ControlType\.', ''; $idAuto = [string]$e.Current.AutomationId
        } catch {}
        $ahora = [DateTime]::Now
        $doble = $ultClic -and (($ahora - $ultClic.t).TotalMilliseconds -lt 450) -and ([math]::Abs($p.X - $ultClic.x) -lt 6) -and ([math]::Abs($p.Y - $ultClic.y) -lt 6)
        Emitir @{ tipo = $(if ($doble) { "doble_clic" } else { "clic" }); boton = $(if ($b -eq 2) { "derecho" } else { "izquierdo" }); ventana = [G]::Titulo($h); elemento = $nombre; tipoElemento = $tipo; idAuto = $idAuto; fx = [math]::Round(($p.X - $rc.Left) / $w, 4); fy = [math]::Round(($p.Y - $rc.Top) / $al, 4) }
        $ultClic = @{ t = $ahora; x = $p.X; y = $p.Y }
      }
    }
    $antes[$b] = $abajo
  }
  # Teclas especiales y atajos (Ctrl/Alt + letra)
  $candidatas = @($TECLAS.Keys)
  if ($ctrl -or $alt) { $candidatas += 0x41..0x5A }
  foreach ($vk in $candidatas) {
    $abajo = ([G]::GetAsyncKeyState($vk) -band 0x8000) -ne 0
    if ($abajo -and -not $antes[$vk]) {
      $fg = [G]::GetForegroundWindow()
      if ($fg -ne $propia) {
        Soltar-Texto
        $nom = if ($TECLAS.ContainsKey($vk)) { $TECLAS[$vk] } else { [string][char]$vk }
        $mods = @(); if ($ctrl) { $mods += "Ctrl" }; if ($alt) { $mods += "Alt" }; if ($shift -and -not $TECLAS.ContainsKey($vk)) { $mods += "Shift" }
        if ($shift -and $TECLAS.ContainsKey($vk) -and $nom -eq "Tab") { $mods += "Shift" }
        Emitir @{ tipo = "tecla"; tecla = (($mods + $nom) -join "+"); ventana = [G]::Titulo($fg) }
      }
    }
    $antes[$vk] = $abajo
  }
}
