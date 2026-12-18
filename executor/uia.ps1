# ═══════════════════════════════════════════════════════════════════════════
# DropRAG Desktop — ejecutor de Windows (UI Automation)
# Proceso persistente: lee órdenes JSON por stdin (una por línea) y responde
# una línea JSON por orden: { id, ok, salida, refs?, ventana?, error? }
# ═══════════════════════════════════════════════════════════════════════════
param([string]$PropiaVentana = "0")
$ErrorActionPreference = "Stop"
$utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class W32 {
  [DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetMenuItemCount(IntPtr menu);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetMenuString(IntPtr menu,uint pos,System.Text.StringBuilder text,int max,uint flags);
  [DllImport("user32.dll")] public static extern bool GetMenuItemRect(IntPtr h,IntPtr menu,uint pos,out RECT r);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, int d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte sc, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(uint acceso, bool heredar, uint pid);
  [DllImport("advapi32.dll", SetLastError = true)] public static extern bool OpenProcessToken(IntPtr proceso, uint acceso, out IntPtr token);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  // ¿El programa de esa ventana se ejecuta como administrador (y nosotros no)? Entonces Windows ignora nuestros clics y teclas.
  public static bool Elevado(IntPtr h) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    IntPtr p = OpenProcess(0x1000, false, pid);
    if (p == IntPtr.Zero) return Marshal.GetLastWin32Error() == 5;
    IntPtr t; bool ok = OpenProcessToken(p, 0x8, out t);
    int err = Marshal.GetLastWin32Error();
    if (ok) CloseHandle(t);
    CloseHandle(p);
    return !ok && err == 5;
  }
}
"@
# Coordenadas reales aunque la pantalla esté escalada al 125 % / 150 %
# Por monitor (-4): bien aunque haya dos pantallas con escalas distintas
$dpiOk = $false
try { $dpiOk = [W32]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch {}
if (-not $dpiOk) { [W32]::SetProcessDPIAware() | Out-Null }
$script:soyAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

# Si el programa va como administrador y nosotros no, Windows descarta nuestros clics sin avisar: lo decimos claro
function Comprobar-Permisos([IntPtr]$h) {
  if ($script:soyAdmin) { return }
  if ([W32]::Elevado($h)) {
    throw "NECESITA_ADMIN: «$(Nombre-Ventana $h)» no permite acceder a esta ventana. Comprueba que ambas aplicaciones están en la misma sesión y con el mismo nivel de permisos. No intentes pulsar en ella."
  }
}

$AE = [System.Windows.Automation.AutomationElement]
$TW = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$propia = [IntPtr]([int64]$PropiaVentana)
$script:objetivo = [IntPtr]::Zero
$script:refs = @{}

$TIPOS = @{
  'Button' = 'Botón'; 'SplitButton' = 'Botón'; 'Edit' = 'Campo'; 'ComboBox' = 'Desplegable';
  'CheckBox' = 'Casilla'; 'RadioButton' = 'Opción'; 'ListItem' = 'Elemento de lista'; 'MenuItem' = 'Menú';
  'TabItem' = 'Pestaña'; 'Hyperlink' = 'Enlace'; 'TreeItem' = 'Elemento de árbol'; 'DataItem' = 'Celda';
  'Spinner' = 'Selector numérico'; 'Slider' = 'Deslizador'; 'Document' = 'Documento'
}

function Escribir-Respuesta($obj) {
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 6))
  [Console]::Out.Flush()
}

function Nombre-Ventana([IntPtr]$h) {
  try { $t = [VentanasRapidas]::Titulo($h); if ($t) { return $t } } catch {}
  return "?"
}

function Objetivo {
  if ($script:objetivo -ne [IntPtr]::Zero -and [W32]::IsWindow($script:objetivo)) { return $script:objetivo }
  $f = [W32]::GetForegroundWindow()
  if ($f -ne [IntPtr]::Zero -and $f -ne $propia) { $script:objetivo = $f; return $f }
  throw "No hay ventana de trabajo. Usa listar_ventanas y activar_ventana, o abrir_programa."
}

function Activar([IntPtr]$h) {
  if ([W32]::IsIconic($h)) { [W32]::ShowWindow($h, 9) | Out-Null }
  [W32]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 120
  if ([W32]::GetForegroundWindow() -ne $h) {
    if (-not [VentanasRapidas]::IsHungAppWindow($h)) { try { $AE::FromHandle($h).SetFocus() } catch {} }
    Start-Sleep -Milliseconds 120
  }
  if ([W32]::GetForegroundWindow() -ne $h) {
    # Windows no deja robar el foco sin una pulsación previa: Shift (no abre menús, a diferencia de Alt)
    [W32]::keybd_event(0x10, 0, 0, [UIntPtr]::Zero)
    [W32]::keybd_event(0x10, 0, 2, [UIntPtr]::Zero)
    [W32]::SetForegroundWindow($h) | Out-Null
    Start-Sleep -Milliseconds 150
  }
}

# Si tras una acción aparece otra ventana delante (un diálogo), pasa a ser la de trabajo
function Seguir-Foco {
  $f = [W32]::GetForegroundWindow()
  if ($f -ne [IntPtr]::Zero -and $f -ne $propia -and $f -ne $script:objetivo) {
    $antes=0; $despues=0
    [W32]::GetWindowThreadProcessId($script:objetivo,[ref]$antes) | Out-Null
    [W32]::GetWindowThreadProcessId($f,[ref]$despues) | Out-Null
    if (!$antes -or $antes -ne $despues) { return " Otra aplicación tomó el foco. Comprueba las ventanas." }
    $script:objetivo = $f
    return " Ahora la ventana activa es «$(Nombre-Ventana $f)»: léela con leer_ventana."
  }
  return ""
}

# Lista de ventanas SIN UI Automation: EnumWindows + InternalGetWindowText no esperan a los programas
# ocupados (Aplifisa trabajando contra la unidad de red dejaba colgada la app entera).
Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class VentanasRapidas {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int InternalGetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static string Titulo(IntPtr h) { var sb = new StringBuilder(512); InternalGetWindowText(h, sb, 512); return sb.ToString(); }
  public static string Clase(IntPtr h) { var sb = new StringBuilder(256); GetClassName(h, sb, 256); return sb.ToString(); }
  public static uint Proceso(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  public static List<IntPtr> Visibles() {
    var l = new List<IntPtr>();
    EnumWindows((h, x) => { if (IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero && Titulo(h).Trim().Length > 0) l.Add(h); return true; }, IntPtr.Zero);
    return l;
  }
}
"@

function Listar-Ventanas {
  $lin = New-Object System.Collections.Generic.List[string]
  foreach ($h in [VentanasRapidas]::Visibles()) {
    try {
      if ($h -eq $propia) { continue }
      if ([VentanasRapidas]::Clase($h) -in @('Shell_TrayWnd', 'Progman', 'WorkerW')) { continue }
      $nombre = [VentanasRapidas]::Titulo($h)
      $proc = try { (Get-Process -Id ([VentanasRapidas]::Proceso($h))).ProcessName } catch { "?" }
      $marca = if ($h -eq $script:objetivo) { "  ← ventana de trabajo" } else { "" }
      $ocup = if ([VentanasRapidas]::IsHungAppWindow($h)) { " (ocupada: está trabajando, espera unos segundos)" } else { "" }
      $rem = if ($proc -match '^(mstsc|msrdc|msrdcw|wfica32|CDViewer|rdpinit|rdpshell)$') { " (escritorio remoto)" } else { "" }
      $lin.Add("id=$([int64]$h) · $nombre · [$proc]$rem$ocup$marca")
    } catch {}
  }
  if ($lin.Count -eq 0) { return "No hay ventanas abiertas. Usa abrir_programa." }
  return "Ventanas abiertas:`n" + ($lin -join "`n")
}

function Activar-Ventana($id) {
  $h = [IntPtr]([int64]$id)
  if (-not [W32]::IsWindow($h)) { throw "No existe la ventana id=$id. Vuelve a listar_ventanas." }
  $script:objetivo = $h
  Activar $h
  return "Ventana de trabajo: «$(Nombre-Ventana $h)». Mírala con una captura."
}

# Busca un acceso directo o programa por nombre aproximado: Escritorio (usuario y público),
# menú Inicio y barra de tareas. Así «aplifisa» encuentra «Aplifisa.lnk» aunque no esté en el PATH.
function Buscar-Acceso([string]$nombre) {
  $n = $nombre.ToLower() -replace '\.(lnk|exe)$',''
  $sitios = @(
    [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'),
    [Environment]::GetFolderPath('StartMenu'), [Environment]::GetFolderPath('CommonStartMenu'),
    (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar')
  ) | Where-Object { $_ -and (Test-Path $_) }
  $todos = @()
  foreach ($d in $sitios) {
    try { $todos += Get-ChildItem -Path $d -Recurse -Depth 3 -Include *.lnk,*.exe,*.url,*.bat,*.cmd -ErrorAction SilentlyContinue } catch {}
  }
  $exacto = $todos | Where-Object { $_.BaseName.ToLower() -eq $n } | Select-Object -First 1
  if ($exacto) { return $exacto.FullName }
  $parecido = $todos | Where-Object { $_.BaseName.ToLower().Contains($n) -or $n.Contains($_.BaseName.ToLower()) } | Select-Object -First 1
  if ($parecido) { return $parecido.FullName }
  return $null
}

function Accesos-Escritorio {
  $l = @()
  foreach ($d in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'))) {
    if ($d -and (Test-Path $d)) { $l += Get-ChildItem -Path $d -ErrorAction SilentlyContinue | ForEach-Object { $_.BaseName } }
  }
  return (($l | Select-Object -Unique -First 40) -join ', ')
}

# Pcont comprueba la letra de la unidad. Nunca crear mapeos ni adivinar un servidor.
function Ruta-Pcont([string]$ruta, $unidades) {
  if ($ruta -notmatch '(?i)^\\\\.*\\pcont\.exe$') {return $ruta}
  if ($ruta -match '(^|\\)\.{1,2}(\\|$)') {throw "RED_PCONT: ruta ambigua."}
  $opciones=@()
  foreach($u in $unidades) {
    $base=([string]$u.red).TrimEnd('\')+'\'
    if ($u.letra -match '^[A-Za-z]:$' -and $base.StartsWith('\\') -and $ruta.StartsWith($base,[StringComparison]::OrdinalIgnoreCase)) {
      $opciones+=([string]$u.letra+'\'+$ruta.Substring($base.Length))
    }
  }
  if ($opciones.Count -ne 1) {throw "RED_PCONT: no hay una unidad de red única para Pcont en esta sesión. Usa el acceso directo habitual del usuario. No abras otra copia por ruta UNC."}
  return $opciones[0]
}
function Ruta-Pcont-Activa([string]$ruta) {
  $lista=@()
  $red=(New-Object -ComObject WScript.Network).EnumNetworkDrives()
  $total=try { $red.Count() } catch { $red.Count }
  for ($i=0;$i -lt $total;$i+=2) { $lista+=@{letra=$red.Item($i);red=$red.Item($i+1)} }
  $r=Ruta-Pcont $ruta $lista
  if (!(Test-Path -LiteralPath $r -PathType Leaf)) { throw "RED_PCONT: la unidad conectada no contiene Pcont. Comprueba el acceso directo habitual." }
  return $r
}

function Abrir-Programa($nombre) {
  $antes = [W32]::GetForegroundWindow()
  if ($nombre -match '^(pcont|pcont\.exe|pcont\.lnk)$') {
    $ruta=Buscar-Acceso 'Pcont'
    if (!$ruta -or $ruta -notmatch '[\\/]Pcont\.(lnk|exe)$') { throw "RED_PCONT: no encuentro el acceso directo exacto de Pcont." }
    $nombre=$ruta
  }
  if ($nombre -match '^\\\\.*\\pcont\.exe$') { $nombre=Ruta-Pcont-Activa $nombre }
  try {
    if ([string]$nombre -match '\.lnk$') {
      # Acceso directo (p. ej. «Pcont» de Aplifisa): se mira a qué apunta y se abre a través del Explorador de Windows,
      # para que arranque como el usuario normal y vea las unidades de red (X:, W:…). Abierto desde aquí (como
      # administrador) programas como Aplifisa se quejan de que «deben iniciarse desde una unidad de red».
      $atajo = (New-Object -ComObject WScript.Shell).CreateShortcut($nombre)
      $destino = $atajo.TargetPath
      if ($destino -match '(^|[\\/])(cmd|powershell|pwsh|wt|bash|wsl|regedit|mmc|diskpart|reg|net|netsh|bcdedit)(\.exe)?$|\.(bat|cmd|ps1|vbs|js|wsf|msi|reg|scr|hta)$') {
        throw "BLOQUEADO: el acceso directo apunta a «$destino» (consola o script)."
      }
      if ($destino -match '^\\\\.*\\pcont\.exe$') {
        $r=Ruta-Pcont-Activa $destino
        $op=@{FilePath=$r;WorkingDirectory=(Split-Path -Parent $r);ErrorAction="Stop"}
        if ($atajo.Arguments) { $op.ArgumentList=$atajo.Arguments }
        Start-Process @op
      } else {
        Start-Process -FilePath "explorer.exe" -ArgumentList ('"' + $nombre + '"') -ErrorAction Stop
      }
    } elseif ($nombre -match '^[A-Za-z]:\\.*pcont\.exe$' -and [IO.Path]::GetFileName($nombre) -eq 'pcont.exe') {
      Start-Process -FilePath $nombre -WorkingDirectory (Split-Path -Parent $nombre) -ErrorAction Stop
    } else {
      Start-Process -FilePath $nombre -ErrorAction Stop
    }
  } catch {
    if ("$($_.Exception.Message)" -match '^(BLOQUEADO|RED_PCONT)' -or $nombre -match '[\\/]pcont\.(exe|lnk)$' -or $destino -match '[\\/]pcont\.exe$') { throw }
    $acceso = Buscar-Acceso $nombre
    if (-not $acceso) {
      throw "No encuentro «$nombre» para abrirlo. Accesos del Escritorio: $(Accesos-Escritorio). Si lo que te enseñaron fue pinchar un icono, haz eso: screenshot y doble clic en el icono (o abre la ruta exacta que aprendiste)."
    }
    Start-Process -FilePath $acceso -ErrorAction Stop
    $nombre = "$nombre (acceso: $acceso)"
  }
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 300
    $f = [W32]::GetForegroundWindow()
    if ($f -ne [IntPtr]::Zero -and $f -ne $antes -and $f -ne $propia) {
      $script:objetivo = $f
      Start-Sleep -Milliseconds 800
      return "Abierto «$nombre». Ventana de trabajo: «$(Nombre-Ventana $f)». Léela con leer_ventana."
    }
  }
  return "He lanzado «$nombre», pero no ha aparecido una ventana nueva delante. Usa listar_ventanas para buscarla."
}

function Valor-De($e) {
  $p = $null
  try {
    if ($e.Current.IsPassword) { return "(contraseña oculta)" }
    if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) {
      $v = [string]$p.Current.Value
      if ($v.Length -gt 300) { $v = $v.Substring(0, 300) + "…" }
      return $v
    }
  } catch {}
  return $null
}

function Texto-Documento($e) {
  $p = $null
  try {
    if ($e.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$p)) {
      return [string]$p.DocumentRange.GetText(6000)
    }
  } catch {}
  return $null
}

# 👁️ Lectura RÁPIDA: toda la ventana en UNA sola petición a Windows (CacheRequest), en vez de
# preguntar elemento por elemento. Es lo que hace que «vea» de un vistazo, como una persona.
function Elementos-Rapido([IntPtr]$h) {
  $raiz = $AE::FromHandle($h)
  $cr = New-Object System.Windows.Automation.CacheRequest
  foreach ($p in @($AE::NameProperty, $AE::ControlTypeProperty, $AE::IsEnabledProperty, $AE::IsOffscreenProperty,
      $AE::BoundingRectangleProperty, $AE::HasKeyboardFocusProperty, $AE::IsPasswordProperty,
      [System.Windows.Automation.ValuePattern]::ValueProperty)) { $cr.Add($p) }
  $cr.TreeFilter = [System.Windows.Automation.Automation]::ControlViewCondition
  $act = $cr.Activate()
  try { return $raiz.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Automation]::ControlViewCondition) }
  finally { $act.Dispose() }
}
function Valor-Cache($e) {
  try { $v = $e.GetCachedPropertyValue([System.Windows.Automation.ValuePattern]::ValueProperty); if ($v -is [string]) { return $v } } catch {}
  return ""
}

function Leer-Ventana([string]$buscar) {
  $b = ([string]$buscar).Trim().ToLowerInvariant()
  $h = Objetivo
  Comprobar-Permisos $h
  $todos = $null
  try { $todos = Elementos-Rapido $h } catch {}
  if ($null -eq $todos) { return Leer-Ventana-Lento $buscar }
  $raiz = $AE::FromHandle($h)
  $script:refs = @{}
  $refsInfo = New-Object System.Collections.Generic.List[object]
  $lineas = New-Object System.Collections.Generic.List[string]
  $n = 0
  $maxN = if ($b) { 40 } else { 350 }
  foreach ($e in $todos) {
    if ($n -ge $maxN) { break }
    try {
      $c = $e.Cached
      if ($c.IsOffscreen) { continue }
      $tipo = $c.ControlType.ProgrammaticName -replace '^ControlType\.', ''
      $nombre = ([string]$c.Name).Trim() -replace '\s+', ' '
      if ($nombre.Length -gt 120) { $nombre = $nombre.Substring(0, 120) + "…" }
      $valor = Valor-Cache $e
      $vale = (-not $b) -or ("$nombre $valor".ToLowerInvariant().Contains($b))
      if (-not $vale) { continue }
      if ($TIPOS.ContainsKey($tipo) -and $c.IsEnabled) {
        $n++
        $script:refs[$n] = $e
        $linea = "[$n] $($TIPOS[$tipo]) «$nombre»"
        if ($c.IsPassword) { $linea += " (contraseña)" }
        elseif ($tipo -eq 'Document') {
          $t = Texto-Documento $e
          if ($t) { $linea += "`n    Contenido: " + ($t -replace '\r?\n', "`n    ") }
        } elseif ($valor -and $valor -ne $nombre) {
          if ($valor.Length -gt 300) { $valor = $valor.Substring(0, 300) + "…" }
          $linea += " = `"$valor`""
        }
        if ($c.HasKeyboardFocus) { $linea += "  ← tiene el foco" }
        $lineas.Add($linea)
        $refsInfo.Add(@{ ref = $n; tipo = $tipo; nombre = $nombre; password = [bool]$c.IsPassword })
      } elseif ($tipo -eq 'Text' -and $nombre) {
        $lineas.Add("Texto: $nombre")
      }
    } catch {}
  }
  $titulo = Nombre-Ventana $h
  $proc = try { (Get-Process -Id $raiz.Current.ProcessId).ProcessName } catch { "?" }
  $cab = "Ventana: «$titulo» [$proc] id=$([int64]$h)`nElementos (usa el número [ref] para clic/escribir):"
  $cuerpo = ($lineas -join "`n")
  if ($cuerpo.Length -gt 14000) { $cuerpo = $cuerpo.Substring(0, 14000) + "`n[…ventana muy larga: recortada]" }
  if ($n -ge $maxN) { $cuerpo += "`n[…hay más elementos; usa leer_ventana con 'buscar' o el buscador del programa]" }
  if ($b -and $n -eq 0) { $cuerpo = "(No hay nada que contenga «$buscar» en esta ventana.)" }
  return @{ salida = "$cab`n$cuerpo"; refs = $refsInfo.ToArray(); ventana = $titulo }
}

function Leer-Ventana-Lento([string]$buscar) {
  $b = ([string]$buscar).Trim().ToLowerInvariant()
  $h = Objetivo
  $raiz = $AE::FromHandle($h)
  $script:refs = @{}
  $refsInfo = New-Object System.Collections.Generic.List[object]
  $lineas = New-Object System.Collections.Generic.List[string]
  $n = 0; $visitados = 0
  $pila = New-Object System.Collections.Stack
  $pila.Push(@($raiz, 0))
  while ($pila.Count -gt 0 -and $visitados -lt 1500 -and $n -lt 350) {
    $item = $pila.Pop(); $e = $item[0]; $prof = $item[1]
    $visitados++
    try {
      $c = $e.Current
      if (-not $c.IsOffscreen -or $prof -eq 0) {
        $tipo = $c.ControlType.ProgrammaticName -replace '^ControlType\.', ''
        $nombre = ([string]$c.Name).Trim() -replace '\s+', ' '
        if ($nombre.Length -gt 120) { $nombre = $nombre.Substring(0, 120) + "…" }
        $vale = (-not $b) -or ("$nombre $(Valor-De $e)".ToLowerInvariant().Contains($b))
        if ($vale -and $TIPOS.ContainsKey($tipo) -and $c.IsEnabled) {
          $n++
          $script:refs[$n] = $e
          $linea = "[$n] $($TIPOS[$tipo]) «$nombre»"
          if ($c.IsPassword) { $linea += " (contraseña)" }
          elseif ($tipo -eq 'Document') {
            $t = Texto-Documento $e
            if ($t) { $linea += "`n    Contenido: " + ($t -replace '\r?\n', "`n    ") }
          } else {
            $v = Valor-De $e
            if ($null -ne $v -and $v -ne '' -and $v -ne $nombre) { $linea += " = `"$v`"" }
          }
          if ($c.HasKeyboardFocus) { $linea += "  ← tiene el foco" }
          $lineas.Add($linea)
          $refsInfo.Add(@{ ref = $n; tipo = $tipo; nombre = $nombre; password = [bool]$c.IsPassword })
        } elseif ($vale -and $tipo -eq 'Text' -and $nombre) {
          $lineas.Add("Texto: $nombre")
        }
      }
      if ($prof -lt 30) {
        # Se apilan los hijos en orden inverso para leerlos de arriba abajo
        $hijos = New-Object System.Collections.Generic.List[object]
        $h2 = $TW.GetFirstChild($e)
        while ($h2 -ne $null -and $hijos.Count -lt 400) { $hijos.Add($h2); $h2 = $TW.GetNextSibling($h2) }
        for ($i = $hijos.Count - 1; $i -ge 0; $i--) { $pila.Push(@($hijos[$i], ($prof + 1))) }
      }
    } catch {}
  }
  $titulo = Nombre-Ventana $h
  $proc = try { (Get-Process -Id $raiz.Current.ProcessId).ProcessName } catch { "?" }
  $cab = "Ventana: «$titulo» [$proc] id=$([int64]$h)`nElementos (usa el número [ref] para clic/escribir):"
  $cuerpo = ($lineas -join "`n")
  if ($cuerpo.Length -gt 14000) { $cuerpo = $cuerpo.Substring(0, 14000) + "`n[…ventana muy larga: recortada]" }
  if ($n -ge 350) { $cuerpo += "`n[…hay más elementos; desplázate o usa atajos de teclado]" }
  return @{ salida = "$cab`n$cuerpo"; refs = $refsInfo.ToArray(); ventana = $titulo }
}

function Elemento($ref) {
  $e = $script:refs[[int]$ref]
  if (-not $e) { throw "No existe el elemento [$ref]. Vuelve a leer la ventana (leer_ventana)." }
  return $e
}

function Clic($ref, [bool]$doble) {
  Comprobar-Permisos (Objetivo)
  $e = Elemento $ref
  $nombre = $e.Current.Name
  # Primero "por dentro" (sin mover el ratón ni quitar el foco al usuario)
  if (-not $doble) {
    $p = $null
    try {
      if ($e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); Start-Sleep -Milliseconds 700; return "Clic en [$ref] «$nombre»." + (Seguir-Foco) + " Comprueba el resultado con leer_ventana." }
      if ($e.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$p)) { $p.Toggle(); Start-Sleep -Milliseconds 400; return "Marcado/desmarcado [$ref] «$nombre». Comprueba con leer_ventana." }
      if ($e.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { $p.Select(); Start-Sleep -Milliseconds 400; return "Seleccionado [$ref] «$nombre». Comprueba con leer_ventana." }
      if ($e.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$p)) { $p.Expand(); Start-Sleep -Milliseconds 400; return "Desplegado [$ref] «$nombre». Léelo con leer_ventana." }
    } catch {}
  }
  # Si el programa no lo admite, clic real con el ratón
  Activar (Objetivo)
  $r = $e.Current.BoundingRectangle
  if (-not $r.IsEmpty -and $r.Width -gt 0 -and -not $e.Current.IsOffscreen) {
    $x = [int]($r.X + $r.Width / 2); $y = [int]($r.Y + $r.Height / 2)
    [W32]::SetCursorPos($x, $y) | Out-Null
    Start-Sleep -Milliseconds 60
    $veces = if ($doble) { 2 } else { 1 }
    for ($i = 0; $i -lt $veces; $i++) {
      [W32]::mouse_event(0x2, 0, 0, 0, [UIntPtr]::Zero)
      [W32]::mouse_event(0x4, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 70
    }
  } else {
    $p = $null
    if ($e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke() }
    elseif ($e.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { $p.Select() }
    elseif ($e.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$p)) { $p.Toggle() }
    else { throw "El elemento [$ref] no está visible. Desplázate (desplazar) y vuelve a leer la ventana." }
  }
  Start-Sleep -Milliseconds 700
  $que = if ($doble) { "Doble clic" } else { "Clic" }
  return "$que en [$ref] «$nombre»." + (Seguir-Foco) + " Comprueba el resultado con leer_ventana."
}

# Clic en una posición de la última captura (para programas que no nombran sus botones)
function Estado-Clic([IntPtr]$h) {
  $r = New-Object W32+RECT
  if (-not [W32]::GetWindowRect($h, [ref]$r)) { throw "Ventana no disponible. Vuelve a capturar." }
  $mon = [System.Windows.Forms.Screen]::FromHandle($h).Bounds
  $frente = [W32]::GetForegroundWindow()
  $menu = [Emergentes]::Hay($h)
  $mapa = ([System.Windows.Forms.Screen]::AllScreens | ForEach-Object { "$($_.DeviceName):$($_.Bounds)" }) -join ";"
  return "$mapa|$frente|$menu|$mon|$($r.Left),$($r.Top),$($r.Right),$($r.Bottom)"
}

function Verificar-Identificacion([IntPtr]$h) {
  $titulo=Nombre-Ventana $h
  if ($titulo -match 'identificaci[oó]n de usuario' -and ($titulo -match 'aplifisa|teamsystem|pcont' -or (Get-Process -Id ([VentanasRapidas]::Proceso($h)) -ErrorAction SilentlyContinue).ProcessName -match 'pcont|aplifisa')) {
    throw "ACCESO_LOCAL: identificación de usuario de Aplifisa. No pulses Iniciar ni escribas datos. Pide al usuario iniciar sesión en Aplifisa y confirmar al terminar."
  }
}

function Clic-Posicion($x, $y, [bool]$doble, [bool]$derecho, $marca, [bool]$soloMover = $false) {
  $c = $script:Captura
  if ($null -eq $c) { throw "Primero mira la ventana con ver_pantalla: las coordenadas son las de esa imagen." }
  if ($c.h -ne (Objetivo)) { throw "La ventana de trabajo ha cambiado desde la última captura. Vuelve a llamar a ver_pantalla." }
  if ($null -ne $marca -and [int]$marca -gt 0) {
    # Por número de marca: el punto exacto lo pone el programa, no la vista de la IA
    $m = $script:Marcas[[int]$marca]
    if (-not $m) { throw "No existe la marca M$marca en la última captura. Vuelve a mirar con ver_pantalla." }
    $sx = $m.sx; $sy = $m.sy; $x = "M$marca"; $y = $m.texto
  } else {
    $px = [double]$x; $py = [double]$y
    if ($px -lt 0 -or $py -lt 0 -or $px -ge $c.w -or $py -ge $c.al) { throw "Coordenadas fuera de la imagen ($($c.w)×$($c.al))." }
    $sx = [int]($c.x + $px / $c.k); $sy = [int]($c.y + $py / $c.k)
  }
  Comprobar-Permisos $c.h
  if ($c.pantalla) {
    if ($c.usada -or (Estado-Clic $c.h) -ne $c.estado) { throw "Captura desactualizada. Vuelve a capturar antes del clic." }
    $c.usada = $true
  } else { Activar $c.h }
  if ($soloMover) {
    $antes = New-Object W32+POINT
    $antes.X = $sx; $antes.Y = $sy
    $destino = [W32]::WindowFromPoint($antes)
    $procA = 0; $procB = 0
    [W32]::GetWindowThreadProcessId($destino,[ref]$procA) | Out-Null
    [W32]::GetWindowThreadProcessId($c.h,[ref]$procB) | Out-Null
    if ($procA -eq 0 -or $procA -ne $procB) { throw "Otra ventana cubre el punto. Vuelve a capturar." }
    if (-not [W32]::SetCursorPos($sx,$sy)) { throw "No se pudo mover el cursor." }
    Start-Sleep -Milliseconds 250
    return "Cursor movido sin pulsar."
  }
  if (-not [W32]::SetCursorPos($sx, $sy)) { throw "Windows no pudo colocar el cursor. Vuelve a capturar." }
  Start-Sleep -Milliseconds 80
  # ¿Qué hay de verdad bajo el ratón? Si otra ventana tapa el punto, no se hace clic a ciegas
  $pt = New-Object W32+POINT; $pt.X = $sx; $pt.Y = $sy
  $debajo = [W32]::GetAncestor([W32]::WindowFromPoint($pt), 2)
  if ($debajo -ne [IntPtr]::Zero -and $debajo -ne $c.h) {
    $pidA = 0; $pidB = 0
    [W32]::GetWindowThreadProcessId($debajo, [ref]$pidA) | Out-Null
    [W32]::GetWindowThreadProcessId($c.h, [ref]$pidB) | Out-Null
    if ($pidA -ne $pidB) {
      if ($c.pantalla) { throw "Otra aplicación cubre el punto. Vuelve a capturar." }
      Activar $c.h
      Start-Sleep -Milliseconds 150
      $debajo = [W32]::GetAncestor([W32]::WindowFromPoint($pt), 2)
      [W32]::GetWindowThreadProcessId($debajo, [ref]$pidA) | Out-Null
      if ($pidA -ne $pidB) { throw "En ese punto hay otra ventana encima («$(Nombre-Ventana $debajo)»), no la de trabajo. Activa la ventana correcta con activar_ventana o maximízala y vuelve a mirar con ver_pantalla." }
    }
  }
  if ($c.pantalla -and ($debajo -eq [IntPtr]::Zero -or (Estado-Clic $c.h) -ne $c.estado)) {
    throw "Cambió la ventana o el menú. Vuelve a capturar."
  }
  $cursor = New-Object W32+POINT
  if (-not [W32]::GetCursorPos([ref]$cursor) -or $cursor.X -ne $sx -or $cursor.Y -ne $sy) {
    throw "El cursor se desplazó. Clic cancelado. Vuelve a capturar."
  }
  $abajo = if ($derecho) { 0x8 } else { 0x2 }; $arriba = if ($derecho) { 0x10 } else { 0x4 }
  $veces = if ($doble) { 2 } else { 1 }
  for ($i = 0; $i -lt $veces; $i++) {
    [W32]::mouse_event($abajo, 0, 0, 0, [UIntPtr]::Zero)
    [W32]::mouse_event($arriba, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 70
  }
  Start-Sleep -Milliseconds 120
  $que = if ($derecho) { "Clic derecho" } elseif ($doble) { "Doble clic" } else { "Clic" }
  return $(if ("$x" -like "M*") { "$que en $x «$y»." } else { "$que en ($x, $y) de la captura." }) + (Seguir-Foco) + " Mira el resultado con ver_pantalla."
}

# ⌨️ Escribir tecla a tecla como una persona (SendInput Unicode). No usa el portapapeles, que en
# programas de contabilidad y escritorios remotos suele estar ocupado o bloqueado («error del portapapeles»).
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class Teclado {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32.dll")] static extern short VkKeyScan(char c);
  static INPUT K(ushort vk, uint fl) { var i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.dwFlags = fl; return i; }
  static void Enviar(INPUT[] a) { SendInput((uint)a.Length, a, Marshal.SizeOf(typeof(INPUT))); }
  public static void Combo(ushort mod, ushort vk) {
    var a = new INPUT[4];
    a[0].type = 1; a[0].u.ki.wVk = mod;
    a[1].type = 1; a[1].u.ki.wVk = vk;
    a[2].type = 1; a[2].u.ki.wVk = vk; a[2].u.ki.dwFlags = 2;
    a[3].type = 1; a[3].u.ki.wVk = mod; a[3].u.ki.dwFlags = 2;
    Enviar(a);
  }
  public static void Tecla(ushort vk) {
    var a = new INPUT[2];
    a[0].type = 1; a[0].u.ki.wVk = vk;
    a[1].type = 1; a[1].u.ki.wVk = vk; a[1].u.ki.dwFlags = 2;
    Enviar(a);
  }
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  public static void Escribir(string t, int pausaMs, IntPtr destino) {
    foreach (char c in t) {
      if (destino == IntPtr.Zero || GetForegroundWindow() != destino) throw new InvalidOperationException("Cambio de ventana. Escritura interrumpida. Verifica el texto parcial.");
      if (c == '\r') continue;
      if (c == '\n') { Tecla(0x0D); Thread.Sleep(pausaMs); continue; }
      if (c == '\t') { Tecla(0x09); Thread.Sleep(pausaMs); continue; }
      // Programas antiguos (rejillas de Aplifisa y similares) ignoran las letras "Unicode" (VK_PACKET):
      // se teclea con la tecla real del teclado (VkKeyScan + Mayús/AltGr) y solo si no existe, en Unicode.
      short vks = VkKeyScan(c);
      if (vks != -1) {
        ushort vk = (ushort)(vks & 0xFF); int est = (vks >> 8) & 0xFF;
        var l = new System.Collections.Generic.List<INPUT>();
        if ((est & 1) != 0) l.Add(K(0x10, 0)); if ((est & 2) != 0) l.Add(K(0x11, 0)); if ((est & 4) != 0) l.Add(K(0x12, 0));
        l.Add(K(vk, 0)); l.Add(K(vk, 2));
        if ((est & 4) != 0) l.Add(K(0x12, 2)); if ((est & 2) != 0) l.Add(K(0x11, 2)); if ((est & 1) != 0) l.Add(K(0x10, 2));
        Enviar(l.ToArray());
      } else {
        var a = new INPUT[2];
        a[0].type = 1; a[0].u.ki.wScan = c; a[0].u.ki.dwFlags = 4;
        a[1].type = 1; a[1].u.ki.wScan = c; a[1].u.ki.dwFlags = 4 | 2;
        Enviar(a);
      }
      if (pausaMs > 0) Thread.Sleep(pausaMs);
    }
  }
}
"@

function Exigir-Foco {
  if ($script:objetivo -eq [IntPtr]::Zero -or [W32]::GetForegroundWindow() -ne $script:objetivo) {
    throw "Cambió la ventana activa. Teclado cancelado. Vuelve a capturar antes de continuar."
  }
}

function Teclear([string]$t) {
  Exigir-Foco
  Comprobar-Permisos (Objetivo)
  try { $f = $AE::FocusedElement; if ($f -and $f.Current.IsPassword) { throw "BLOQUEADO POR SEGURIDAD: el campo activo es de contraseña. Las contraseñas las escribe el usuario." } } catch { if ("$_" -match 'BLOQUEADO') { throw } }
  Exigir-Foco
  if ($t.Length -le 400) { [Teclado]::Escribir($t, 30, $script:objetivo); Start-Sleep -Milliseconds 150 } else { Pegar-Texto $t }
  return "Escrito en el campo activo." + (Seguir-Foco) + " Comprueba el resultado con ver_pantalla."
}

function Pegar-Texto([string]$t) {
  if ($t.Length -eq 0) { return }
  # El portapapeles puede estar ocupado por otro programa: se reintenta y, si no, se escribe tecla a tecla
  $ok = $false
  for ($i = 0; $i -lt 6 -and -not $ok; $i++) {
    try { [System.Windows.Forms.Clipboard]::SetText($t); $ok = $true } catch { Start-Sleep -Milliseconds 150 }
  }
  if (-not $ok) { [Teclado]::Escribir($t, 8, $script:objetivo); Start-Sleep -Milliseconds 150; return }
  Start-Sleep -Milliseconds 80
  Exigir-Foco
  [System.Windows.Forms.SendKeys]::SendWait("^v")
  Start-Sleep -Milliseconds 250
}

function Escribir($ref, [string]$texto, [bool]$borrar) {
  Comprobar-Permisos (Objetivo)
  $e = Elemento $ref
  if ($e.Current.IsPassword) { throw "BLOQUEADO POR SEGURIDAD: es un campo de contraseña. Las contraseñas las escribe el usuario." }
  # Primero "por dentro": se fija el valor del campo sin teclado ni portapapeles
  $vp = $null
  try {
    if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp) -and -not $vp.Current.IsReadOnly) {
      $nuevo = if ($borrar) { $texto } else { [string]$vp.Current.Value + $texto }
      $vp.SetValue($nuevo)
      Start-Sleep -Milliseconds 200
      if ([string]$vp.Current.Value -eq $nuevo) { return "Escrito en [$ref] «$($e.Current.Name)». Valor actual del campo: `"$(Valor-De $e)`"." }
    }
  } catch {}
  Activar (Objetivo)
  $r = $e.Current.BoundingRectangle
  if (-not $r.IsEmpty -and $r.Width -gt 0 -and -not $e.Current.IsOffscreen) {
    [W32]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)) | Out-Null
    [W32]::mouse_event(0x2, 0, 0, 0, [UIntPtr]::Zero)
    [W32]::mouse_event(0x4, 0, 0, 0, [UIntPtr]::Zero)
  } else {
    try { $e.SetFocus() } catch {}
  }
  Start-Sleep -Milliseconds 150
  if ($borrar) {
    Exigir-Foco
    [System.Windows.Forms.SendKeys]::SendWait("^a"); Start-Sleep -Milliseconds 80
    Exigir-Foco
    [System.Windows.Forms.SendKeys]::SendWait("{DEL}"); Start-Sleep -Milliseconds 80
  }
  if ($texto.Length -le 400) { [Teclado]::Escribir($texto, 30, $script:objetivo); Start-Sleep -Milliseconds 150 } else { Pegar-Texto $texto }
  $v = Valor-De $e
  $comp = if ($null -ne $v) { " Valor actual del campo: `"$v`"." } else { " Comprueba el resultado con leer_ventana." }
  return "Escrito en [$ref] «$($e.Current.Name)».$comp"
}

$TECLAS = @{
  'enter' = '{ENTER}'; 'intro' = '{ENTER}'; 'return' = '{ENTER}'; 'tab' = '{TAB}'; 'escape' = '{ESC}'; 'esc' = '{ESC}';
  'backspace' = '{BACKSPACE}'; 'retroceso' = '{BACKSPACE}'; 'delete' = '{DEL}'; 'supr' = '{DEL}'; 'insert' = '{INS}';
  'arrowup' = '{UP}'; 'up' = '{UP}'; 'arriba' = '{UP}'; 'arrowdown' = '{DOWN}'; 'down' = '{DOWN}'; 'abajo' = '{DOWN}';
  'arrowleft' = '{LEFT}'; 'left' = '{LEFT}'; 'izquierda' = '{LEFT}'; 'arrowright' = '{RIGHT}'; 'right' = '{RIGHT}'; 'derecha' = '{RIGHT}';
  'home' = '{HOME}'; 'inicio' = '{HOME}'; 'end' = '{END}'; 'fin' = '{END}'; 'pageup' = '{PGUP}'; 'pagedown' = '{PGDN}';
  'space' = ' '; 'espacio' = ' '
}

function Pulsar-Tecla([string]$tecla) {
  Exigir-Foco
  Comprobar-Permisos (Objetivo)
  $partes = @($tecla -split '\+' | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })
  if ($partes.Count -eq 0) { throw "Tecla vacía." }
  $mods = ''
  if ($partes.Count -gt 1) {
    foreach ($m in $partes[0..($partes.Count - 2)]) {
      switch -Regex ($m.ToLower()) {
        '^(ctrl|control|cmd)$' { $mods += '^' }
        '^alt$' { $mods += '%' }
        '^(shift|mayus|mayús)$' { $mods += '+' }
        default { throw "Modificador no reconocido: $m (usa Ctrl, Alt o Shift)." }
      }
    }
  }
  $k = $partes[-1]; $kl = $k.ToLower()
  # Tecla Windows (sola o Win+R, Win+D, Win+E…): SendKeys no la tiene, va por SendInput.
  if ($kl -match '^(win|windows|super|meta|lwin)$' -or ($partes.Count -gt 1 -and $partes[0].ToLower() -match '^(win|windows|super|meta|lwin)$')) {
    $vkWin = 0x5B
    if ($partes.Count -eq 1) { [Teclado]::Tecla($vkWin) }
    else {
      $letra = [string]$partes[-1]
      $vk = if ($letra.Length -eq 1) { [int][char]$letra.ToUpper() } else { 0 }
      if ($vk -eq 0) { throw "Con Win solo se admite una letra (Win+R, Win+D, Win+E…)." }
      [Teclado]::Combo($vkWin, [uint16]$vk)
    }
    Start-Sleep -Milliseconds 700
    return "Pulsado $tecla."
  }
  if ($TECLAS.ContainsKey($kl)) { $cod = $TECLAS[$kl] }
  elseif ($kl -match '^f([1-9]|1[0-2])$') { $cod = "{F$($Matches[1])}" }
  elseif ($k.Length -eq 1) { $cod = if ('+^%~(){}[]'.Contains($k)) { "{$k}" } else { $kl } }
  else { throw "Tecla no reconocida: $k" }
  Exigir-Foco
  [System.Windows.Forms.SendKeys]::SendWait("$mods$cod")
  Start-Sleep -Milliseconds 500
  return "Pulsado $tecla." + (Seguir-Foco)
}

function Desplazar([string]$dir, $ref) {
  $h = Objetivo
  Activar $h
  $r = if ($null -ne $ref) { (Elemento $ref).Current.BoundingRectangle } else { $AE::FromHandle($h).Current.BoundingRectangle }
  [W32]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)) | Out-Null
  $delta = if ($dir -eq 'arriba') { 600 } else { -600 }
  [W32]::mouse_event(0x0800, 0, 0, $delta, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 400
  return "Desplazado hacia $dir. Vuelve a leer la ventana."
}

# Captura de la ventana de trabajo (JPEG, máx. 1600 px) para que el agente la VEA
# ── Marcas: cada botón, campo y texto visible lleva un número en la captura ─────
# Como una persona: ve la pantalla entera de un vistazo y señala "esto". La IA dice
# "M12" y el clic va al centro exacto de ese elemento, sin adivinar píxeles.
function Esperar-WinRT($op, [Type]$tipo) {
  $t = $script:asTask.MakeGenericMethod($tipo).Invoke($null, @($op))
  $t.Wait(8000) | Out-Null
  return $t.Result
}
function Leer-Texto-Imagen($bmp) {
  # OCR de Windows (viene con Windows 10/11): lee los textos de programas que no los exponen
  if ($script:ocrNo) { return @() }
  try {
    if (-not $script:ocr) {
      Add-Type -AssemblyName System.Runtime.WindowsRuntime
      $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
      $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
      $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
      $script:asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
      $script:ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
      if (-not $script:ocr) { $script:ocrNo = $true; return @() }
    }
    # Letra pequeña de programas de gestión: se amplía (hasta x2) para leerla mejor
    $max = [double][Windows.Media.Ocr.OcrEngine]::MaxImageDimension
    $f = [Math]::Min(2.0, $max / [Math]::Max($bmp.Width, $bmp.Height))
    $img = $bmp
    if ([Math]::Abs($f - 1.0) -gt 0.05) {
      $img = New-Object System.Drawing.Bitmap ([int]($bmp.Width * $f)), ([int]($bmp.Height * $f))
      $g = [System.Drawing.Graphics]::FromImage($img)
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $g.DrawImage($bmp, 0, 0, $img.Width, $img.Height); $g.Dispose()
    }
    $ms = New-Object System.IO.MemoryStream
    $img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Bmp)
    if ($img -ne $bmp) { $img.Dispose() }
    $ms.Position = 0
    $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
    $dec = Esperar-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $sb = Esperar-WinRT ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $r = Esperar-WinRT ($script:ocr.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
    $ms.Dispose()
    # Cada línea se parte donde hay un hueco grande: «Fecha      Cuenta» son dos etiquetas
    $trozos = New-Object System.Collections.Generic.List[object]
    foreach ($linea in $r.Lines) {
      $act = $null
      foreach ($p in $linea.Words) {
        $b = $p.BoundingRect
        $x = $b.X / $f; $y = $b.Y / $f; $w = $b.Width / $f; $hh = $b.Height / $f
        if ($act -and ($x - ($act.x + $act.w)) -le [Math]::Max(8, $hh * 1.3)) {
          $x2 = [Math]::Max($act.x + $act.w, $x + $w); $y2 = [Math]::Max($act.y + $act.h, $y + $hh)
          $act.y = [Math]::Min($act.y, $y); $act.w = $x2 - $act.x; $act.h = $y2 - $act.y
          $act.texto += " " + $p.Text
        } else {
          if ($act) { $trozos.Add($act) }
          $act = @{ x = $x; y = $y; w = $w; h = $hh; texto = $p.Text }
        }
      }
      if ($act) { $trozos.Add($act) }
    }
    return $trozos.ToArray()
  } catch { $script:ocrNo = $true; return @() }
}

# 👁️ Comparar dos fotos de la ventana: dónde ha cambiado algo (en C#, rápido)
Add-Type -ReferencedAssemblies System.Drawing @"
using System; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices;
public static class Dif {
  public static Rectangle Cambios(Bitmap a, Bitmap b, int umbral) {
    if (a.Width != b.Width || a.Height != b.Height) return new Rectangle(0, 0, b.Width, b.Height);
    var r = new Rectangle(0, 0, a.Width, a.Height);
    var da = a.LockBits(r, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    var db = b.LockBits(r, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    int n = da.Stride * a.Height; byte[] pa = new byte[n], pb = new byte[n];
    Marshal.Copy(da.Scan0, pa, 0, n); Marshal.Copy(db.Scan0, pb, 0, n);
    int paso = da.Stride;
    a.UnlockBits(da); b.UnlockBits(db);
    int minx = int.MaxValue, miny = int.MaxValue, maxx = -1, maxy = -1;
    for (int y = 0; y < a.Height; y += 2) {
      int f = y * paso;
      for (int x = 0; x < a.Width; x += 2) {
        int i = f + x * 4;
        int d = Math.Abs(pa[i] - pb[i]) + Math.Abs(pa[i + 1] - pb[i + 1]) + Math.Abs(pa[i + 2] - pb[i + 2]);
        if (d > umbral) { if (x < minx) minx = x; if (y < miny) miny = y; if (x > maxx) maxx = x; if (y > maxy) maxy = y; }
      }
    }
    if (maxx < 0) return Rectangle.Empty;
    return Rectangle.FromLTRB(minx, miny, Math.Min(a.Width, maxx + 2), Math.Min(a.Height, maxy + 2));
  }
}
"@
# El cursor que parpadea no cuenta como cambio
function Sin-Cambios($d) { return ($d.IsEmpty -or ($d.Width -le 6 -and $d.Height -le 40)) }

# ¿La ventana es de un ESCRITORIO REMOTO / RemoteApp / Citrix? (el programa corre en el servidor y aquí solo llega la imagen)
function Es-Remoto([IntPtr]$h) {
  $pidV = 0; [W32]::GetWindowThreadProcessId($h, [ref]$pidV) | Out-Null
  $p = try { (Get-Process -Id $pidV).ProcessName } catch { "" }
  return ($p -match '^(mstsc|msrdc|msrdcw|wfica32|CDViewer|rdpinit|rdpshell|vmconnect|AnyDesk|TeamViewer)$')
}
# Una foto «en blanco» (todo del mismo color) no sirve: entonces se fotografía la pantalla de verdad
function Foto-Vacia($bmp) {
  $c0 = $bmp.GetPixel([int]($bmp.Width / 2), [int]($bmp.Height / 2)).ToArgb()
  for ($i = 1; $i -le 40; $i++) {
    $x = [int](($bmp.Width - 1) * (($i * 37) % 100) / 100); $y = [int](($bmp.Height - 1) * (($i * 53) % 100) / 100)
    if ($bmp.GetPixel($x, $y).ToArgb() -ne $c0) { return $false }
  }
  return $true
}

# ¿Hay un menú desplegable, lista o aviso del mismo programa abierto encima de su ventana?
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class Emergentes {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Ri, B; }
  delegate bool Cb(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Cb f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static bool Hay(IntPtr ventana) {
    uint pidV; GetWindowThreadProcessId(ventana, out pidV);
    R rv; if (!GetWindowRect(ventana, out rv)) return false;
    bool hay = false;
    EnumWindows((h, l) => {
      if (h == ventana || !IsWindowVisible(h)) return true;
      var c = new StringBuilder(64); GetClassName(h, c, 64);
      string clase = c.ToString();
      uint pid; GetWindowThreadProcessId(h, out pid);
      bool menu = clase == "#32768";
      if (!menu && pid != pidV) return true;
      R r; if (!GetWindowRect(h, out r)) return true;
      if (r.Ri - r.L < 4 || r.B - r.T < 4) return true;
      // Que caiga (al menos en parte) sobre la ventana de trabajo y no sea otra ventana grande del programa
      bool cruza = r.L < rv.Ri && r.Ri > rv.L && r.T < rv.B && r.B > rv.T;
      bool pequena = (long)(r.Ri - r.L) * (r.B - r.T) < (long)(rv.Ri - rv.L) * (rv.B - rv.T) * 0.9;
      if (cruza && (menu || pequena)) { hay = true; return false; }
      return true;
    }, IntPtr.Zero);
    return hay;
  }
}
"@

function Capturar([IntPtr]$h) {
  $rc = New-Object W32+RECT
  [W32]::GetWindowRect($h, [ref]$rc) | Out-Null
  $w = $rc.Right - $rc.Left; $al = $rc.Bottom - $rc.Top
  if ($w -lt 10 -or $al -lt 10) { throw "La ventana de trabajo no está visible." }
  $bmp = New-Object System.Drawing.Bitmap $w, $al
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $remoto = Es-Remoto $h
  $ok = $false
  # 📋 Menús desplegables, listas y avisos del programa son ventanas APARTE: PrintWindow no los ve
  # (parecía que «el clic no hacía nada»). Si hay alguno abierto encima, se fotografía la pantalla tal cual.
  $emergente = $false
  try { $emergente = [Emergentes]::Hay($h) } catch {}
  if ($emergente) {
    $g.CopyFromScreen($rc.Left, $rc.Top, 0, 0, $bmp.Size); $ok = $true
  } elseif (-not $remoto) {
    # PrintWindow fotografía la ventana aunque esté detrás de otras: no se le quita la pantalla al usuario
    $hdc = $g.GetHdc(); $ok = [W32]::PrintWindow($h, $hdc, 2); $g.ReleaseHdc($hdc)
    if ($ok -and (Foto-Vacia $bmp)) { $ok = $false }
  }
  if (-not $ok) {
    # Escritorio remoto o foto vacía: se trae la ventana delante y se fotografía la pantalla tal cual se ve
    Activar $h; Start-Sleep -Milliseconds 200
    [W32]::GetWindowRect($h, [ref]$rc) | Out-Null
    $g.CopyFromScreen($rc.Left, $rc.Top, 0, 0, $bmp.Size)
  }
  $g.Dispose()
  return @{ bmp = $bmp; rc = $rc; remoto = $remoto }
}

function Poner-Marcas([IntPtr]$h, $rc, $bmp, $zona) {
  # Sin zona: se numera todo de nuevo. Con zona: se conservan las marcas de fuera
  # (los números que la IA ya conoce siguen valiendo) y solo se renumera lo que ha cambiado.
  if ($null -eq $zona) { $script:Marcas = @{} }
  else {
    foreach ($k in @($script:Marcas.Keys)) {
      $m = $script:Marcas[$k]; $cx = $m.x + $m.w / 2; $cy = $m.y + $m.h / 2
      if ($cx -ge $zona.X -and $cx -le $zona.Right -and $cy -ge $zona.Y -and $cy -le $zona.Bottom) { $script:Marcas.Remove($k) }
    }
  }
  $lista = New-Object System.Collections.Generic.List[object]
  $W = $rc.Right - $rc.Left; $H = $rc.Bottom - $rc.Top
  # 1) Lo que Windows sabe del programa (botones, campos, pestañas, desplegables…), en una sola petición
  try {
    $todos = Elementos-Rapido $h
    foreach ($e in $todos) {
      if ($lista.Count -ge 200) { break }
      try {
        $c = $e.Cached
        $tipo = $c.ControlType.ProgrammaticName -replace '^ControlType\.', ''
        if (-not $TIPOS.ContainsKey($tipo) -or $c.IsOffscreen) { continue }
        $b = $c.BoundingRectangle
        $x = $b.X - $rc.Left; $y = $b.Y - $rc.Top
        $dentro = $true
        if ($null -ne $zona) { $cx = $x + $b.Width / 2; $cy = $y + $b.Height / 2; $dentro = ($cx -ge $zona.X -and $cx -le $zona.Right -and $cy -ge $zona.Y -and $cy -le $zona.Bottom) }
        if ($dentro -and -not $b.IsEmpty -and $b.Width -ge 4 -and $b.Height -ge 4 -and $x -ge 0 -and $y -ge 0 -and ($x + $b.Width) -le ($W + 2) -and ($y + $b.Height) -le ($H + 2) -and ($b.Width * $b.Height) -lt ($W * $H * 0.4)) {
          $nombre = ([string]$c.Name).Trim() -replace '\s+', ' '
          if ($nombre.Length -gt 60) { $nombre = $nombre.Substring(0, 60) + "…" }
          $v = ""
          if (-not $c.IsPassword -and $tipo -ne 'Document') { $v = Valor-Cache $e; if ($v.Length -gt 40) { $v = $v.Substring(0, 40) + "…" } }
          $lista.Add(@{ x = $x; y = $y; w = $b.Width; h = $b.Height; tipo = $TIPOS[$tipo]; texto = $nombre; valor = $v; ui = $true })
        }
      } catch {}
    }
  } catch {}
  # 2) Los textos que se VEN (etiquetas, botones dibujados, celdas), con el OCR de Windows
  $ox = 0; $oy = 0; $img = $bmp
  if ($null -ne $zona) { $img = $bmp.Clone([System.Drawing.Rectangle]$zona, $bmp.PixelFormat); $ox = $zona.X; $oy = $zona.Y }
  $textos = Leer-Texto-Imagen $img
  if ($img -ne $bmp) { $img.Dispose() }
  foreach ($t in $textos) {
    if ($lista.Count -ge 260) { break }
    $t.x += $ox; $t.y += $oy
    $cx = $t.x + $t.w / 2; $cy = $t.y + $t.h / 2
    $tapado = $false
    foreach ($m in $lista) { if ($m.ui -and $m.texto -and $cx -ge $m.x -and $cx -le ($m.x + $m.w) -and $cy -ge $m.y -and $cy -le ($m.y + $m.h)) { $tapado = $true; break } }
    if (-not $tapado) { $lista.Add(@{ x = $t.x; y = $t.y; w = $t.w; h = $t.h; tipo = "texto"; texto = $t.texto; valor = ""; ui = $false }) }
  }
  $n = 0
  if ($script:Marcas.Count) { $n = ($script:Marcas.Keys | Measure-Object -Maximum).Maximum }
  $lineas = New-Object System.Collections.Generic.List[string]
  $nuevas = New-Object System.Collections.Generic.List[object]
  foreach ($m in ($lista | Sort-Object { [int]($_.y / 12) }, { $_.x })) {
    $n++
    $m.n = $n
    $m.sx = [int]($rc.Left + $m.x + $m.w / 2); $m.sy = [int]($rc.Top + $m.y + $m.h / 2)
    $script:Marcas[$n] = $m
    $nuevas.Add($m)
    $l = "M$n $($m.tipo) «$($m.texto)»"
    if ($m.valor -and $m.valor -ne $m.texto) { $l += " = `"$($m.valor)`"" }
    $lineas.Add($l)
  }
  return @{ lineas = $lineas; nuevas = $nuevas }
}

function Dibujar-Marcas($bmp, [double]$k, $lista, [double]$ox, [double]$oy) {
  if (-not $lista -or $lista.Count -eq 0) { return }
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $fuente = New-Object System.Drawing.Font "Arial", 7, ([System.Drawing.FontStyle]::Bold)
  $blanco = [System.Drawing.Brushes]::White
  foreach ($m in $lista) {
    $col = if ($m.ui) { [System.Drawing.Color]::FromArgb(220, 30, 90, 230) } else { [System.Drawing.Color]::FromArgb(220, 230, 110, 0) }
    $lapiz = New-Object System.Drawing.Pen $col, 1
    $x = [float](($m.x - $ox) * $k); $y = [float](($m.y - $oy) * $k)
    $g.DrawRectangle($lapiz, $x, $y, [float]([Math]::Max(2, $m.w * $k)), [float]([Math]::Max(2, $m.h * $k)))
    $txt = "$($m.n)"
    $tam = $g.MeasureString($txt, $fuente)
    $fondo = New-Object System.Drawing.SolidBrush $col
    $ly = [Math]::Max(0, $y - $tam.Height + 2)
    $g.FillRectangle($fondo, $x, $ly, $tam.Width, $tam.Height - 2)
    $g.DrawString($txt, $fuente, $blanco, $x, $ly - 1)
    $fondo.Dispose(); $lapiz.Dispose()
  }
  $fuente.Dispose(); $g.Dispose()
}

function A-Jpeg($bmp) {
  $ms = New-Object System.IO.MemoryStream
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
  $par = New-Object System.Drawing.Imaging.EncoderParameters 1
  $par.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 80L
  $bmp.Save($ms, $codec, $par)
  return "data:image/jpeg;base64," + [Convert]::ToBase64String($ms.ToArray())
}

function Texto-Marcas($lineas, [string]$cabecera) {
  if (-not $lineas -or $lineas.Count -eq 0) { return "" }
  $t = ($lineas -join "`n")
  if ($t.Length -gt 9000) { $t = $t.Substring(0, 9000) + "`n[…más marcas]" }
  return "`n$cabecera (número en la imagen; azul = elemento del programa, naranja = texto leído). Para pulsar, usa marca=N; un campo vacío suele estar justo a la derecha o debajo de su etiqueta:`n" + $t
}

# 🖥️ Modo uso de ordenador (como Claude): se ve la PANTALLA entera donde está el programa, con sus
# menús, desplegables, avisos y diálogos, no solo la foto de su ventana. Las coordenadas son las de esa pantalla.
function Controles-Visibles($h,$mon,$k,$bmp) {
  # Win32: las barras de menú clásicas se consultan sin recorrer el árbol UIA del programa.
  try {
    $menu = [W32]::GetMenu($h)
    if ($menu -ne [IntPtr]::Zero) {
      $n = [Math]::Min(40,[W32]::GetMenuItemCount($menu))
      for ($j=0; $j -lt $n; $j++) {
        $txt = New-Object System.Text.StringBuilder 128
        $r = New-Object W32+RECT
        if ([W32]::GetMenuString($menu,$j,$txt,128,1024) -le 0 -or ![W32]::GetMenuItemRect($h,$menu,$j,[ref]$r)) { continue }
        $x = [int]((($r.Left+$r.Right)/2-$mon.Left)*$k)
        $y = [int]((($r.Top+$r.Bottom)/2-$mon.Top)*$k)
        if ($x -ge 0 -and $x -lt $bmp.Width -and $y -ge 0 -and $y -lt $bmp.Height -and $r.Right -gt $r.Left) {
          @{origen="menu";texto=$txt.ToString().Replace('&','');x=$x;y=$y;w=[int](($r.Right-$r.Left)*$k);h=[int](($r.Bottom-$r.Top)*$k)}
        }
      }
    }
  } catch {}
  # Lee la imagen antes de dibujar la cuadrícula. No extraer texto de otras ventanas.
  foreach ($t in (Leer-Texto-Imagen $bmp)) {
    if ($t.texto.Length -gt 64 -or $t.texto -notmatch '[a-zA-Z]') { continue }
    $x = [int]($t.x+$t.w/2); $y = [int]($t.y+$t.h/2)
    $pt = New-Object W32+POINT
    $pt.X = [int]($mon.Left+$x/$k); $pt.Y = [int]($mon.Top+$y/$k)
    $p1=0; $p2=0
    [W32]::GetWindowThreadProcessId([W32]::WindowFromPoint($pt),[ref]$p1) | Out-Null
    [W32]::GetWindowThreadProcessId($h,[ref]$p2) | Out-Null
    if ($p1 -ne 0 -and $p1 -eq $p2) {
      @{origen="ocr";texto=$t.texto;x=$x;y=$y;w=[int]$t.w;h=[int]$t.h}
    }
  }
}

function Ver-Pantalla-Completa([IntPtr]$h) {
  $script:Captura = $null
  $emergente = $false
  try { $emergente = [Emergentes]::Hay($h) } catch {}
  # Si hay un menú abierto no se toca nada (traer la ventana delante lo cerraría)
  if (-not $emergente -and [W32]::GetForegroundWindow() -ne $h) { try { Activar $h; Start-Sleep -Milliseconds 250 } catch {} }
  $mon = [System.Windows.Forms.Screen]::FromHandle($h).Bounds
  $estado = Estado-Clic $h
  $bmp = New-Object System.Drawing.Bitmap $mon.Width, $mon.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($mon.Left, $mon.Top, 0, 0, $bmp.Size)
  $g.Dispose()
  # Detectar una captura vacía antes de superponer las líneas de la cuadrícula.
  if ($bmp.Width -lt 90 -or $bmp.Height -lt 64 -or (Foto-Vacia $bmp) -or (Estado-Clic $h) -ne $estado) {
    $bmp.Dispose()
    throw "La pantalla está vacía o cambió durante la captura. Vuelve a mirar antes de actuar."
  }
  $rcActual = New-Object W32+RECT
  [W32]::GetWindowRect($h, [ref]$rcActual) | Out-Null
  $contexto = "Monitor $($mon.Width)x$($mon.Height) en ($($mon.Left),$($mon.Top)), pantallas: $([System.Windows.Forms.Screen]::AllScreens.Count). Coordenadas relativas a la imagen, sin sumar el origen."
  if ($rcActual.Left -lt ($mon.Left-15) -or $rcActual.Right -gt ($mon.Right+15) -or $rcActual.Top -lt ($mon.Top-15) -or $rcActual.Bottom -gt ($mon.Bottom+15)) {
    $contexto += " Ventana parcialmente visible. Si el control no se ve, no pulses a ciegas."
  }
  $k = [Math]::Min(1.0, 1600.0 / [Math]::Max($mon.Width, $mon.Height))
  if ($k -lt 1.0) {
    $peq = New-Object System.Drawing.Bitmap ([int]($mon.Width * $k)), ([int]($mon.Height * $k))
    $g2 = [System.Drawing.Graphics]::FromImage($peq)
    $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g2.DrawImage($bmp, 0, 0, $peq.Width, $peq.Height)
    $g2.Dispose(); $bmp.Dispose(); $bmp = $peq
  }
  $controles = @()
  try { $controles = @(Controles-Visibles $h $mon $k $bmp | Select-Object -First 65) } catch {}
  if ((Estado-Clic $h) -ne $estado) { $bmp.Dispose(); throw "Cambió la ventana durante la lectura de controles. Vuelve a capturar." }
  # Cuadrícula tenue cada 100 px con su número: ayuda a la IA a calcular bien x e y (programas antiguos sin marcas)
  try {
    $gr = [System.Drawing.Graphics]::FromImage($bmp)
    $lapiz = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(55, 255, 0, 160)), 1
    $fuente = New-Object System.Drawing.Font "Arial", 9
    $pincel = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(190, 200, 0, 120))
    for ($gx = 100; $gx -lt $bmp.Width; $gx += 100) { $gr.DrawLine($lapiz, $gx, 0, $gx, $bmp.Height); $gr.DrawString("$gx", $fuente, $pincel, $gx + 2, 2); $gr.DrawString("$gx", $fuente, $pincel, $gx + 2, $bmp.Height - 16) }
    for ($gy = 100; $gy -lt $bmp.Height; $gy += 100) { $gr.DrawLine($lapiz, 0, $gy, $bmp.Width, $gy); $gr.DrawString("$gy", $fuente, $pincel, 2, $gy + 2); $gr.DrawString("$gy", $fuente, $pincel, $bmp.Width - 34, $gy + 2) }
    $gr.Dispose(); $lapiz.Dispose(); $fuente.Dispose(); $pincel.Dispose()
  } catch {}
  $script:Captura = @{ h = $h; x = $mon.Left; y = $mon.Top; k = $k; w = $bmp.Width; al = $bmp.Height; pantalla = $true; estado = $estado; usada = $false }
  $script:Marcas = @{}
  $nombreV = Nombre-Ventana $h
  $img = A-Jpeg $bmp; $bmp.Dispose()
  return @{ salida = "Captura de la pantalla donde está «$nombreV» ($($script:Captura.w)×$($script:Captura.al) px), con los menús y avisos abiertos."; contexto = $contexto; controles = $controles; imagen = $img; ancho = $script:Captura.w; alto = $script:Captura.al }
}

# Ver como una persona: espera a que la pantalla se quede quieta, recuerda la anterior
# y, tras una acción, solo enseña a la IA lo que ha CAMBIADO (o nada si sigue igual).
function Ver-Pantalla([bool]$silencioso, [bool]$limpia) {
  $h = Objetivo
  Comprobar-Permisos $h
  if ([W32]::IsIconic($h)) { [W32]::ShowWindow($h, 9) | Out-Null; Start-Sleep -Milliseconds 300 }
  # 1) Esperar a que el programa termine de reaccionar (sin esperas fijas): dos fotos seguidas iguales
  $cap = Capturar $h
  for ($i = 0; $i -lt 12; $i++) {
    Start-Sleep -Milliseconds 150
    $otra = Capturar $h
    $quieta = Sin-Cambios ([Dif]::Cambios($cap.bmp, $otra.bmp, 40))
    $cap.bmp.Dispose(); $cap = $otra
    if ($quieta) { break }
  }
  $bmp = $cap.bmp; $rc = $cap.rc
  $w = $rc.Right - $rc.Left; $al = $rc.Bottom - $rc.Top
  # 2) ¿Qué ha cambiado desde lo último que vio la IA?
  $zona = $null; $nada = $false
  $p = $script:Previa; $c = $script:Captura
  if ($silencioso -and -not $limpia -and $p -and $c -and $p.h -eq $h -and $c.h -eq $h -and $c.x -eq $rc.Left -and $c.y -eq $rc.Top -and $p.bmp.Width -eq $w -and $p.bmp.Height -eq $al) {
    $d = [Dif]::Cambios($p.bmp, $bmp, 40)
    if (Sin-Cambios $d) { $nada = $true }
    elseif (($d.Width * $d.Height) -lt ($w * $al * 0.35)) {
      $m = 30
      $x0 = [Math]::Max(0, $d.X - $m); $y0 = [Math]::Max(0, $d.Y - $m)
      $zona = [System.Drawing.Rectangle]::FromLTRB($x0, $y0, [Math]::Min($w, $d.Right + $m), [Math]::Min($al, $d.Bottom + $m))
    }
  }
  if ($p) { $p.bmp.Dispose() }
  $script:Previa = @{ h = $h; bmp = $bmp.Clone() }
  $nombreV = Nombre-Ventana $h
  if ($nada) {
    $bmp.Dispose()
    return @{ salida = "La ventana «$nombreV» no ha cambiado: sigue igual que en la última captura que viste."; marcas = "" }
  }
  if ($null -ne $zona) {
    # 3a) Solo la zona que ha cambiado: mucho más rápido y barato de mirar
    $res = @{ lineas = @(); nuevas = @() }
    try { $res = Poner-Marcas $h $rc $bmp $zona } catch {}
    $recorte = $bmp.Clone([System.Drawing.Rectangle]$zona, $bmp.PixelFormat)
    $bmp.Dispose()
    $k2 = [Math]::Min(1.0, 1600.0 / [Math]::Max($recorte.Width, $recorte.Height))
    if ($k2 -lt 1.0) {
      $peq = New-Object System.Drawing.Bitmap ([int]($recorte.Width * $k2)), ([int]($recorte.Height * $k2))
      $g2 = [System.Drawing.Graphics]::FromImage($peq); $g2.DrawImage($recorte, 0, 0, $peq.Width, $peq.Height); $g2.Dispose(); $recorte.Dispose(); $recorte = $peq
    }
    Dibujar-Marcas $recorte $k2 $res.nuevas $zona.X $zona.Y
    $img = A-Jpeg $recorte; $recorte.Dispose()
    $k = $c.k
    $txt = "Solo ha cambiado una parte de «$nombreV»: te adjunto ESE RECORTE (lo demás sigue igual que en la captura anterior; en la captura completa el recorte va de ($([int]($zona.X * $k)), $([int]($zona.Y * $k))) a ($([int]($zona.Right * $k)), $([int]($zona.Bottom * $k)))). Las marcas de fuera conservan su número."
    $mt = Texto-Marcas $res.lineas "Marcas nuevas en el recorte"
    return @{ salida = $txt + $mt; marcas = $mt; imagen = $img }
  }
  # 3b) Pantalla nueva o primera vez: captura completa con todo numerado
  $res = @{ lineas = @(); nuevas = @() }
  try { $res = Poner-Marcas $h $rc $bmp $null } catch { $script:Marcas = @{} }
  $k = [Math]::Min(1.0, 1600.0 / [Math]::Max($w, $al))
  if ($k -lt 1.0) {
    $peq = New-Object System.Drawing.Bitmap ([int]($w * $k)), ([int]($al * $k))
    $g2 = [System.Drawing.Graphics]::FromImage($peq)
    $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g2.DrawImage($bmp, 0, 0, $peq.Width, $peq.Height)
    $g2.Dispose(); $bmp.Dispose(); $bmp = $peq
  }
  if ($limpia) {
    $script:Captura = @{ h = $h; x = $rc.Left; y = $rc.Top; k = $k; w = $bmp.Width; al = $bmp.Height }
    $img = A-Jpeg $bmp; $bmp.Dispose()
    return @{ salida = "Captura de «$nombreV» ($($script:Captura.w)×$($script:Captura.al) px)."; imagen = $img; ancho = $script:Captura.w; alto = $script:Captura.al }
  }
  $controles = @()
  try { $controles = @(Controles-Visibles $h $mon $k $bmp | Select-Object -First 65) } catch {}
  if ((Estado-Clic $h) -ne $estado) { $bmp.Dispose(); throw "Cambió la ventana durante la lectura de controles. Vuelve a capturar." }
  # Cuadrícula tenue cada 100 px con números: para lo que no tenga marca
  $gr = [System.Drawing.Graphics]::FromImage($bmp)
  $lapiz = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(60, 255, 0, 160)), 1
  $fuente = New-Object System.Drawing.Font "Arial", 9
  $pincel = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(170, 200, 0, 120))
  for ($gx = 100; $gx -lt $bmp.Width; $gx += 100) { $gr.DrawLine($lapiz, $gx, 0, $gx, $bmp.Height); $gr.DrawString("$gx", $fuente, $pincel, $gx + 2, 2) }
  for ($gy = 100; $gy -lt $bmp.Height; $gy += 100) { $gr.DrawLine($lapiz, 0, $gy, $bmp.Width, $gy); $gr.DrawString("$gy", $fuente, $pincel, 2, $gy + 2) }
  $gr.Dispose(); $lapiz.Dispose(); $fuente.Dispose(); $pincel.Dispose()
  Dibujar-Marcas $bmp $k $res.nuevas 0 0
  $script:Captura = @{ h = $h; x = $rc.Left; y = $rc.Top; k = $k; w = $bmp.Width; al = $bmp.Height }
  $img = A-Jpeg $bmp; $bmp.Dispose()
  $mt = Texto-Marcas $res.lineas "Marcas de esta captura"
  $notaRemoto = if ($cap.remoto) { " OJO: este programa va por ESCRITORIO REMOTO (corre en el servidor): por dentro no se ven sus botones, solo la imagen. Trabaja con las marcas naranjas (textos leídos), clic_posicion y el TECLADO (Tab, Enter, atajos): es lo más fiable." } else { "" }
  return @{ salida = "Captura de «$nombreV» adjunta a continuación ($($script:Captura.w)×$($script:Captura.al) px, cuadrícula cada 100 px)." + $notaRemoto + $mt; marcas = $mt; imagen = $img }
}

# 🔍 Lupa: amplía una zona de la última captura a resolución real (letra pequeña: listados, asientos, importes)
# y lee sus textos fila a fila. No cambia la captura de referencia: los clics siguen con sus marcas y coordenadas.
function Ampliar-Zona($x1, $y1, $x2, $y2) {
  $c = $script:Captura
  if ($null -eq $c) { throw "Primero mira la pantalla: la zona se indica en píxeles de la última captura." }
  $h = Objetivo
  if ($c.h -ne $h) { throw "La ventana de trabajo ha cambiado desde la última captura. Vuelve a mirar la pantalla." }
  Comprobar-Permisos $h
  $k = [double]$c.k
  $ax = [Math]::Max(0.0, [Math]::Min([double]$x1, [double]$x2)); $bx = [Math]::Min([double]$c.w, [Math]::Max([double]$x1, [double]$x2))
  $ay = [Math]::Max(0.0, [Math]::Min([double]$y1, [double]$y2)); $by = [Math]::Min([double]$c.al, [Math]::Max([double]$y1, [double]$y2))
  if (($bx - $ax) -lt 6 -or ($by - $ay) -lt 6) { throw "Zona demasiado pequeña o fuera de la imagen: pasa x1, y1 (arriba a la izquierda) y x2, y2 (abajo a la derecha) en píxeles de la última captura ($($c.w)×$($c.al))." }
  # Zona en coordenadas de PANTALLA, fotografiada tal cual se ve (con menús y avisos)
  $sx = [int]($c.x + $ax / $k); $sy = [int]($c.y + $ay / $k)
  $sw = [int][Math]::Max(8, ($bx - $ax) / $k); $sh = [int][Math]::Max(8, ($by - $ay) / $k)
  if (-not $c.pantalla) {
    # Foto de ventana: si la ventana está tapada, se trae delante (salvo que haya un menú abierto)
    $emergente = $false
    try { $emergente = [Emergentes]::Hay($h) } catch {}
    if (-not $emergente -and [W32]::GetForegroundWindow() -ne $h) { try { Activar $h; Start-Sleep -Milliseconds 200 } catch {} }
  }
  $recorte = New-Object System.Drawing.Bitmap $sw, $sh
  $g0 = [System.Drawing.Graphics]::FromImage($recorte)
  $g0.CopyFromScreen($sx, $sy, 0, 0, $recorte.Size)
  $g0.Dispose()
  # Textos leídos a resolución real (más fiable que en la captura reducida)
  $textos = @()
  try { $textos = @(Leer-Texto-Imagen $recorte) } catch {}
  # Se agranda hasta x3 (sin pasar de 1600 px) para que la letra pequeña se vea nítida
  $f = [Math]::Min(3.0, 1600.0 / [Math]::Max($recorte.Width, $recorte.Height))
  $img = $recorte
  if ([Math]::Abs($f - 1.0) -gt 0.05) {
    $img = New-Object System.Drawing.Bitmap ([int]($recorte.Width * $f)), ([int]($recorte.Height * $f))
    $g = [System.Drawing.Graphics]::FromImage($img)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($recorte, 0, 0, $img.Width, $img.Height); $g.Dispose(); $recorte.Dispose()
  }
  # Las marcas de la captura que caen en la zona, con su mismo número (para hacer clic con ellas)
  $lista = New-Object System.Collections.Generic.List[object]
  if ($script:Marcas) {
    foreach ($m in $script:Marcas.Values) {
      if ($null -eq $m.sx) { continue }
      if ($m.sx -ge $sx -and $m.sx -le ($sx + $sw) -and $m.sy -ge $sy -and $m.sy -le ($sy + $sh)) {
        $lista.Add(@{ x = $m.sx - $m.w / 2; y = $m.sy - $m.h / 2; w = $m.w; h = $m.h; n = $m.n; ui = $m.ui; texto = $m.texto })
      }
    }
  }
  Dibujar-Marcas $img $f $lista $sx $sy
  $jpeg = A-Jpeg $img; $img.Dispose()
  # Textos agrupados por filas, de arriba abajo y de izquierda a derecha
  $filas = New-Object System.Collections.Generic.List[object]
  foreach ($t in ($textos | Sort-Object { $_.y + $_.h / 2 }, { $_.x })) {
    $ty = $t.y + $t.h / 2
    $fila = $null
    foreach ($fl in $filas) { if ([Math]::Abs($fl.cy - $ty) -le [Math]::Max(4, $t.h * 0.6)) { $fila = $fl; break } }
    if (-not $fila) { $fila = @{ cy = $ty; items = New-Object System.Collections.Generic.List[object] }; $filas.Add($fila) }
    $fila.items.Add($t)
  }
  $lineas = @(foreach ($fl in ($filas | Sort-Object { $_.cy })) { (@($fl.items | Sort-Object { $_.x }) | ForEach-Object { $_.texto }) -join "  |  " })
  $txt = ($lineas -join "`n")
  if ($txt.Length -gt 6000) { $txt = $txt.Substring(0, 6000) + "`n[…]" }
  $marcasZona = @($lista | Sort-Object { $_.n } | ForEach-Object { "M$($_.n) «$($_.texto)»" }) -join ", "
  if ($marcasZona.Length -gt 2500) { $marcasZona = $marcasZona.Substring(0, 2500) + "…" }
  $r = 1.0 / $f * 1.0
  $ex = [int]$ax; $ey = [int]$ay; $esc = [Math]::Round(($bx - $ax) / [double]$img.Width, 3)
  $salida = "🔍 Zona ($ex, $ey)–($([int]$bx), $([int]$by)) de la última captura, ampliada a resolución real (imagen adjunta). Para hacer clic usa coordenadas de la captura completa (o las MARCAS, mismo número): un punto (xa, ya) de esta ampliación es x = $ex + xa × $esc, y = $ey + ya × $esc."
  if ($txt) { $salida += "`nTextos leídos en la zona, fila a fila (columnas separadas por |):`n" + $txt }
  if ($marcasZona) { $salida += "`nMarcas en la zona: " + $marcasZona }
  return @{ salida = $salida; imagen = $jpeg }
}

# Clic en una posición RELATIVA de la ventana de trabajo (0..1), grabada al enseñar: iconos y botones sin nombre
function Clic-Relativo($fx, $fy, [bool]$doble) {
  $h = Objetivo
  Comprobar-Permisos $h
  Activar $h
  $rc = New-Object W32+RECT
  [W32]::GetWindowRect($h, [ref]$rc) | Out-Null
  $sx = [int]($rc.Left + [double]$fx * ($rc.Right - $rc.Left)); $sy = [int]($rc.Top + [double]$fy * ($rc.Bottom - $rc.Top))
  [W32]::SetCursorPos($sx, $sy) | Out-Null
  Start-Sleep -Milliseconds 80
  $veces = if ($doble) { 2 } else { 1 }
  for ($i = 0; $i -lt $veces; $i++) {
    [W32]::mouse_event(0x2, 0, 0, 0, [UIntPtr]::Zero)
    [W32]::mouse_event(0x4, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 70
  }
  Start-Sleep -Milliseconds 300
  return "Clic en la posición enseñada de «$(Nombre-Ventana $h)»." + (Seguir-Foco)
}

function Info-Punto($x, $y) {
  $c = $script:Captura
  if ($null -eq $c) { return @{ salida = ""; nombre = "" } }
  $sx = [int]($c.x + [double]$x / $c.k); $sy = [int]($c.y + [double]$y / $c.k)
  $nombre = ""; $pwd = $false; $tipo = ""
  try {
    $e = $AE::FromPoint((New-Object System.Windows.Point $sx, $sy))
    if ($e) { $nombre = ([string]$e.Current.Name).Trim(); $pwd = [bool]$e.Current.IsPassword; $tipo = $e.Current.ControlType.ProgrammaticName -replace '^ControlType\.', '' }
  } catch {}
  if (-not $nombre -and $script:Marcas) {
    $rx = $sx - $c.x; $ry = $sy - $c.y
    foreach ($m in $script:Marcas.Values) { if ($rx -ge $m.x -and $rx -le ($m.x + $m.w) -and $ry -ge $m.y -and $ry -le ($m.y + $m.h)) { $nombre = $m.texto; break } }
  }
  return @{ salida = $nombre; nombre = $nombre; password = $pwd; tipo = $tipo }
}

# Modo "Enséñame": qué ventana y qué campo tiene el usuario delante (sin tocar nada)
function Muestra([bool]$conImagen) {
  $f = [W32]::GetForegroundWindow()
  if ($f -eq [IntPtr]::Zero -or $f -eq $propia) { return @{ salida = ""; propia = $true } }
  $v = $AE::FromHandle($f)
  $proc = try { (Get-Process -Id $v.Current.ProcessId).ProcessName } catch { "?" }
  $foco = @{}
  try {
    $e = $AE::FocusedElement
    if ($e) {
      $c = $e.Current
      $foco = @{ tipo = ($c.ControlType.ProgrammaticName -replace '^ControlType\.', ''); nombre = ([string]$c.Name).Trim(); valor = $(if ($c.IsPassword) { "(contraseña)" } else { [string](Valor-De $e) }) }
    }
  } catch {}
  $res = @{ salida = ""; ventana = $v.Current.Name; proceso = $proc; foco = $foco }
  if ($conImagen) {
    $antes = $script:objetivo
    $script:objetivo = $f
    try { $res.imagen = (Ver-Pantalla).imagen } catch {}
    $script:objetivo = $antes
  }
  return $res
}


# ── 📼 RECETAS GRABADAS (Aplifisa) ────────────────────────────────────────────
# Pasos fijos, sin IA: clic en un punto RELATIVO del monitor (la ventana va maximizada), comprobando
# antes que debajo está el programa correcto y, si se pide, que el OCR lee la palabra esperada.
function Receta-Quitar-Acentos([string]$t) {
  $n = $t.Normalize([Text.NormalizationForm]::FormD)
  return (($n.ToCharArray() | Where-Object { [Globalization.CharUnicodeInfo]::GetUnicodeCategory($_) -ne 'NonSpacingMark' }) -join '').ToLower()
}
function Receta-Proceso([IntPtr]$h) { try { return (Get-Process -Id ([VentanasRapidas]::Proceso($h))).ProcessName } catch { return "" } }
function Receta-Ventanas([string]$proc) {
  $l = @()
  foreach ($h in [VentanasRapidas]::Visibles()) {
    if ($h -eq $propia) { continue }
    $p = Receta-Proceso $h
    if ($p -match $proc) { $l += @{ h = $h; titulo = [VentanasRapidas]::Titulo($h); proceso = $p } }
  }
  return $l
}
function Receta-Ventana([string]$proc, [string]$titulo, [int]$ms, [bool]$maximizar) {
  $fin = (Get-Date).AddMilliseconds([Math]::Max(500, $ms))
  do {
    foreach ($v in (Receta-Ventanas $proc)) {
      if ($v.titulo -match $titulo) {
        $script:objetivo = $v.h
        if ($maximizar) { [W32]::ShowWindow($v.h, 3) | Out-Null; Start-Sleep -Milliseconds 300 }
        Activar $v.h
        return @{ salida = "Ventana «$($v.titulo)»."; titulo = $v.titulo }
      }
    }
    Start-Sleep -Milliseconds 400
  } while ((Get-Date) -lt $fin)
  $hay = (Receta-Ventanas $proc | ForEach-Object { "«$($_.titulo)»" }) -join ", "
  throw "RECETA: no aparece la ventana /$titulo/. Abiertas de [$proc]: $hay"
}
function Receta-Foto([double]$fx1, [double]$fy1, [double]$fx2, [double]$fy2) {
  $mon = [System.Windows.Forms.Screen]::FromHandle((Objetivo)).Bounds
  $x1 = [int]($mon.Left + $fx1 * $mon.Width); $y1 = [int]($mon.Top + $fy1 * $mon.Height)
  $w = [Math]::Max(8, [int](($fx2 - $fx1) * $mon.Width)); $hh = [Math]::Max(8, [int](($fy2 - $fy1) * $mon.Height))
  $bmp = New-Object System.Drawing.Bitmap $w, $hh
  $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($x1, $y1, 0, 0, $bmp.Size); $g.Dispose()
  return @{ bmp = $bmp; x = $x1; y = $y1 }
}
function Receta-Leer([double]$fx1, [double]$fy1, [double]$fx2, [double]$fy2) {
  $f = Receta-Foto $fx1 $fy1 $fx2 $fy2
  $t = @(Leer-Texto-Imagen $f.bmp)
  $f.bmp.Dispose()
  return @{ salida = (($t | ForEach-Object { $_.texto }) -join " | "); trozos = @($t | ForEach-Object { @{ texto = $_.texto; x = [int]($f.x + $_.x + $_.w / 2); y = [int]($f.y + $_.y + $_.h / 2) } }) }
}
function Receta-Pulsar([int]$sx, [int]$sy, [string]$proc, [bool]$doble) {
  if (-not [W32]::SetCursorPos($sx, $sy)) { throw "RECETA: no se pudo mover el ratón." }
  Start-Sleep -Milliseconds 120
  $pt = New-Object W32+POINT; $pt.X = $sx; $pt.Y = $sy
  $debajo = [W32]::GetAncestor([W32]::WindowFromPoint($pt), 2)
  $p = Receta-Proceso $debajo
  if ($proc -and $p -notmatch $proc) { throw "RECETA: en ($sx,$sy) está «$([VentanasRapidas]::Titulo($debajo))» [$p], no el programa [$proc]. No pulso." }
  $veces = if ($doble) { 2 } else { 1 }
  for ($i = 0; $i -lt $veces; $i++) { [W32]::mouse_event(0x2, 0, 0, 0, [UIntPtr]::Zero); [W32]::mouse_event(0x4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 70 }
  Start-Sleep -Milliseconds 250
}
# Clic en (fx, fy) del monitor. Con «texto»: antes, el OCR de una franja alrededor del punto tiene que leerlo.
function Receta-Clic($a) {
  $h = Objetivo
  $mon = [System.Windows.Forms.Screen]::FromHandle($h).Bounds
  $sx = [int]($mon.Left + [double]$a.fx * $mon.Width); $sy = [int]($mon.Top + [double]$a.fy * $mon.Height)
  $leido = ""
  if ($a.texto) {
    $ancho = if ($a.ancho) { [double]$a.ancho } else { 0.09 }
    $l = Receta-Leer ([double]$a.fx - $ancho / 2) ([double]$a.fy - 0.014) ([double]$a.fx + $ancho / 2) ([double]$a.fy + 0.014)
    $leido = $l.salida
    $quiero = Receta-Quitar-Acentos ([string]$a.texto)
    if ($leido -and -not (Receta-Quitar-Acentos $leido).Contains($quiero)) { throw "RECETA: esperaba «$($a.texto)» en ese punto y leo «$leido». No pulso." }
  }
  Receta-Pulsar $sx $sy ([string]$a.proceso) ([bool]$a.doble)
  return @{ salida = "Clic en «$($a.texto)» ($sx,$sy)" + $(if ($leido) { " · OCR: $leido" } else { "" }) }
}
# Clic en una palabra que el OCR encuentre dentro de la ventana activa (botones Sí/Aceptar de avisos que cambian de sitio)
function Receta-Clic-Texto($a) {
  $h = Objetivo
  $rc = New-Object W32+RECT; [W32]::GetWindowRect($h, [ref]$rc) | Out-Null
  $mon = [System.Windows.Forms.Screen]::FromHandle($h).Bounds
  $l = Receta-Leer (($rc.Left - $mon.Left) / $mon.Width) (($rc.Top - $mon.Top) / $mon.Height) (($rc.Right - $mon.Left) / $mon.Width) (($rc.Bottom - $mon.Top) / $mon.Height)
  $quiero = Receta-Quitar-Acentos ([string]$a.texto)
  $t = @($l.trozos | Where-Object { (Receta-Quitar-Acentos $_.texto).Trim() -eq $quiero })
  if ($t.Count -ne 1) { throw "RECETA: busco el botón «$($a.texto)» y no lo encuentro claro ($($t.Count)). Leo: $($l.salida)" }
  Receta-Pulsar $t[0].x $t[0].y ([string]$a.proceso) $false
  return @{ salida = "Clic en «$($a.texto)». La ventana decía: $($l.salida)"; texto = $l.salida }
}
function Receta-Texto-Ventana {
  $h = Objetivo
  $rc = New-Object W32+RECT; [W32]::GetWindowRect($h, [ref]$rc) | Out-Null
  $mon = [System.Windows.Forms.Screen]::FromHandle($h).Bounds
  $l = Receta-Leer (($rc.Left - $mon.Left) / $mon.Width) (($rc.Top - $mon.Top) / $mon.Height) (($rc.Right - $mon.Left) / $mon.Width) (($rc.Bottom - $mon.Top) / $mon.Height)
  return @{ salida = $l.salida; titulo = [VentanasRapidas]::Titulo($h) }
}
function Receta-Tecla([string]$tecla) {
  $h = Objetivo
  if ([W32]::GetForegroundWindow() -ne $h) { Activar $h }
  return @{ salida = (Pulsar-Tecla $tecla) }
}
function Receta-Escribir([string]$texto) {
  $h = Objetivo
  if ([W32]::GetForegroundWindow() -ne $h) { Activar $h }
  Pegar-Texto $texto
  Start-Sleep -Milliseconds 200
  return @{ salida = "Escrito." }
}
function Receta-Abrir([string]$ruta) {
  if (-not (Test-Path -LiteralPath $ruta)) { throw "RECETA: no existe $ruta" }
  Start-Process -FilePath $ruta | Out-Null
  return @{ salida = "Abierto $ruta" }
}
function Receta-Cerrar-Proceso([string]$proc) {
  $n = 0
  foreach ($pr in @(Get-Process | Where-Object { $_.ProcessName -match $proc })) { try { if ($pr.CloseMainWindow()) { $n++ } } catch {} }
  Start-Sleep -Milliseconds 2000
  return @{ salida = "Pedido cierre a $n programas [$proc]." }
}
function Receta-Ruta-Proceso([string]$proc) {
  $r = @(Get-Process | Where-Object { $_.ProcessName -match $proc } | ForEach-Object { try { $_.Path } catch { "" } })
  return @{ salida = ($r -join "; "); rutas = $r }
}

# ── Bucle principal ──────────────────────────────────────────────────────────
Escribir-Respuesta @{ id = 0; ok = $true; salida = "listo" }
while ($true) {
  $linea = [Console]::In.ReadLine()
  if ($null -eq $linea) { break }
  $id = $null
  try {
    $o = $linea | ConvertFrom-Json
    $id = $o.id
    $a = $o.args
    if ($o.accion -in @('clic','doble_clic','clic_posicion','clic_relativo','teclear','escribir','pulsar_tecla')) { Verificar-Identificacion (Objetivo) }
    switch ($o.accion) {
      'listar_ventanas' { $res = @{ salida = (Listar-Ventanas) } }
      'activar_ventana' { $res = @{ salida = (Activar-Ventana $a.id) } }
      'abrir_programa'  { $res = @{ salida = (Abrir-Programa ([string]$a.nombre)) } }
      'leer_ventana'    { $res = Leer-Ventana ([string]$a.buscar) }
      'clic'            { $res = @{ salida = (Clic $a.ref $false) } }
      'doble_clic'      { $res = @{ salida = (Clic $a.ref $true) } }
      'escribir'        { $res = @{ salida = (Escribir $a.ref ([string]$a.texto) ([bool]$a.borrar)) } }
      'pulsar_tecla'    { $res = @{ salida = (Pulsar-Tecla ([string]$a.tecla)) } }
      'desplazar'       { $res = @{ salida = (Desplazar ([string]$a.direccion) $a.ref) } }
      'ventana_trabajo' { $res = @{ salida = (Nombre-Ventana (Objetivo)) } }
      'ver_pantalla'    { if ([bool]$a.limpia) { $h0 = Objetivo; Comprobar-Permisos $h0; if ([W32]::IsIconic($h0)) { [W32]::ShowWindow($h0, 9) | Out-Null; Start-Sleep -Milliseconds 300 }; $res = Ver-Pantalla-Completa $h0 } else { $res = Ver-Pantalla ([bool]$a.silencioso) ([bool]$a.limpia) } }
      'info_punto'      { $res = Info-Punto $a.x $a.y }
      'clic_relativo'   { $res = @{ salida = (Clic-Relativo $a.fx $a.fy ([bool]$a.doble)) } }
      'mover_puntero'   { $res = @{ salida = (Clic-Posicion $a.x $a.y $false $false $null $true) } }
      'clic_posicion'   { $res = @{ salida = (Clic-Posicion $a.x $a.y ([bool]$a.doble) ([bool]$a.derecho) $a.marca) } }
      'ampliar_zona'    { $res = Ampliar-Zona $a.x1 $a.y1 $a.x2 $a.y2 }
      'teclear'         { $res = @{ salida = (Teclear ([string]$a.texto)) } }
      'muestra'         { $res = Muestra ([bool]$a.imagen) }
      'receta_ventana'  { $res = Receta-Ventana ([string]$a.proceso) ([string]$a.titulo) ([int]$a.ms) ([bool]$a.maximizar) }
      'receta_clic'     { $res = Receta-Clic $a }
      'receta_clic_texto' { $res = Receta-Clic-Texto $a }
      'receta_leer'     { $res = Receta-Leer ([double]$a.fx1) ([double]$a.fy1) ([double]$a.fx2) ([double]$a.fy2) }
      'receta_texto_ventana' { $res = Receta-Texto-Ventana }
      'receta_tecla'    { $res = Receta-Tecla ([string]$a.tecla) }
      'receta_escribir' { $res = Receta-Escribir ([string]$a.texto) }
      'receta_abrir'    { $res = Receta-Abrir ([string]$a.ruta) }
      'receta_cerrar'   { $res = Receta-Cerrar-Proceso ([string]$a.proceso) }
      'receta_rutas'    { $res = Receta-Ruta-Proceso ([string]$a.proceso) }
      default { throw "Acción desconocida: $($o.accion)" }
    }
    $res.id = $id; $res.ok = $true
  } catch {
    $res = @{ id = $id; ok = $false; error = $_.Exception.Message }
  }
  Escribir-Respuesta $res
}
