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

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class W32 {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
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
    throw "«$(Nombre-Ventana $h)» se está ejecutando como ADMINISTRADOR y Windows no deja que otro programa le haga clic ni escriba en él. Solución (una vez): cierra YouAI Operator y ábrelo con botón derecho › «Ejecutar como administrador». Díselo al usuario con estas palabras y espera."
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
  try { return $AE::FromHandle($h).Current.Name } catch { return "?" }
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
    try { $AE::FromHandle($h).SetFocus() } catch {}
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
    $script:objetivo = $f
    return " Ahora la ventana activa es «$(Nombre-Ventana $f)»: léela con leer_ventana."
  }
  return ""
}

function Listar-Ventanas {
  $lin = New-Object System.Collections.Generic.List[string]
  $vs = $AE::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($v in $vs) {
    try {
      $c = $v.Current
      $h = [IntPtr]$c.NativeWindowHandle
      if ($h -eq [IntPtr]::Zero -or $h -eq $propia -or $c.IsOffscreen -or [string]::IsNullOrWhiteSpace($c.Name)) { continue }
      if ($c.ClassName -in @('Shell_TrayWnd', 'Progman', 'WorkerW')) { continue }
      $proc = try { (Get-Process -Id $c.ProcessId).ProcessName } catch { "?" }
      $marca = if ($h -eq $script:objetivo) { "  ← ventana de trabajo" } else { "" }
      $lin.Add("id=$([int64]$h) · $($c.Name) · [$proc]$marca")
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
  return "Ventana de trabajo: «$(Nombre-Ventana $h)». Léela con leer_ventana."
}

function Abrir-Programa($nombre) {
  $antes = [W32]::GetForegroundWindow()
  Start-Process -FilePath $nombre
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

function Leer-Ventana {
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
        if ($TIPOS.ContainsKey($tipo) -and $c.IsEnabled) {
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
        } elseif ($tipo -eq 'Text' -and $nombre) {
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
function Clic-Posicion($x, $y, [bool]$doble, [bool]$derecho, $marca) {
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
    if ($px -lt 0 -or $py -lt 0 -or $px -gt $c.w -or $py -gt $c.al) { throw "Coordenadas fuera de la imagen ($($c.w)×$($c.al))." }
    $sx = [int]($c.x + $px / $c.k); $sy = [int]($c.y + $py / $c.k)
  }
  Comprobar-Permisos $c.h
  Activar $c.h
  [W32]::SetCursorPos($sx, $sy) | Out-Null
  Start-Sleep -Milliseconds 80
  # ¿Qué hay de verdad bajo el ratón? Si otra ventana tapa el punto, no se hace clic a ciegas
  $pt = New-Object W32+POINT; $pt.X = $sx; $pt.Y = $sy
  $debajo = [W32]::GetAncestor([W32]::WindowFromPoint($pt), 2)
  if ($debajo -ne [IntPtr]::Zero -and $debajo -ne $c.h) {
    $pidA = 0; $pidB = 0
    [W32]::GetWindowThreadProcessId($debajo, [ref]$pidA) | Out-Null
    [W32]::GetWindowThreadProcessId($c.h, [ref]$pidB) | Out-Null
    if ($pidA -ne $pidB) {
      Activar $c.h
      Start-Sleep -Milliseconds 150
      $debajo = [W32]::GetAncestor([W32]::WindowFromPoint($pt), 2)
      [W32]::GetWindowThreadProcessId($debajo, [ref]$pidA) | Out-Null
      if ($pidA -ne $pidB) { throw "En ese punto hay otra ventana encima («$(Nombre-Ventana $debajo)»), no la de trabajo. Activa la ventana correcta con activar_ventana o maximízala y vuelve a mirar con ver_pantalla." }
    }
  }
  $abajo = if ($derecho) { 0x8 } else { 0x2 }; $arriba = if ($derecho) { 0x10 } else { 0x4 }
  $veces = if ($doble) { 2 } else { 1 }
  for ($i = 0; $i -lt $veces; $i++) {
    [W32]::mouse_event($abajo, 0, 0, 0, [UIntPtr]::Zero)
    [W32]::mouse_event($arriba, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 70
  }
  Start-Sleep -Milliseconds 600
  $que = if ($derecho) { "Clic derecho" } elseif ($doble) { "Doble clic" } else { "Clic" }
  return $(if ("$x" -like "M*") { "$que en $x «$y»." } else { "$que en ($x, $y) de la captura." }) + (Seguir-Foco) + " Mira el resultado con ver_pantalla."
}

function Teclear([string]$t) {
  Comprobar-Permisos (Objetivo)
  Activar (Objetivo)
  Pegar-Texto $t
  return "Escrito en el campo activo." + (Seguir-Foco) + " Comprueba el resultado con ver_pantalla."
}

function Pegar-Texto([string]$t) {
  if ($t.Length -eq 0) { return }
  [System.Windows.Forms.Clipboard]::SetText($t)
  Start-Sleep -Milliseconds 80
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
    [System.Windows.Forms.SendKeys]::SendWait("^a"); Start-Sleep -Milliseconds 80
    [System.Windows.Forms.SendKeys]::SendWait("{DEL}"); Start-Sleep -Milliseconds 80
  }
  Pegar-Texto $texto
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
  if ($TECLAS.ContainsKey($kl)) { $cod = $TECLAS[$kl] }
  elseif ($kl -match '^f([1-9]|1[0-2])$') { $cod = "{F$($Matches[1])}" }
  elseif ($k.Length -eq 1) { $cod = if ('+^%~(){}[]'.Contains($k)) { "{$k}" } else { $kl } }
  else { throw "Tecla no reconocida: $k" }
  Activar (Objetivo)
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

function Poner-Marcas([IntPtr]$h, $rc, $bmp) {
  $script:Marcas = @{}
  $lista = New-Object System.Collections.Generic.List[object]
  $W = $rc.Right - $rc.Left; $H = $rc.Bottom - $rc.Top
  # 1) Lo que Windows sabe del programa (botones, campos, pestañas, desplegables…)
  try {
    $pila = New-Object System.Collections.Stack
    $pila.Push(@($AE::FromHandle($h), 0)); $vistos = 0
    while ($pila.Count -gt 0 -and $vistos -lt 2500 -and $lista.Count -lt 200) {
      $it = $pila.Pop(); $e = $it[0]; $prof = $it[1]; $vistos++
      try {
        $c = $e.Current
        $tipo = $c.ControlType.ProgrammaticName -replace '^ControlType\.', ''
        if ($prof -gt 0 -and $TIPOS.ContainsKey($tipo) -and -not $c.IsOffscreen) {
          $b = $c.BoundingRectangle
          $x = $b.X - $rc.Left; $y = $b.Y - $rc.Top
          if (-not $b.IsEmpty -and $b.Width -ge 4 -and $b.Height -ge 4 -and $x -ge 0 -and $y -ge 0 -and ($x + $b.Width) -le ($W + 2) -and ($y + $b.Height) -le ($H + 2) -and ($b.Width * $b.Height) -lt ($W * $H * 0.4)) {
            $nombre = ([string]$c.Name).Trim() -replace '\s+', ' '
            if ($nombre.Length -gt 60) { $nombre = $nombre.Substring(0, 60) + "…" }
            $v = ""
            if (-not $c.IsPassword -and $tipo -ne 'Document') { $v = [string](Valor-De $e); if ($v.Length -gt 40) { $v = $v.Substring(0, 40) + "…" } }
            $lista.Add(@{ x = $x; y = $y; w = $b.Width; h = $b.Height; tipo = $TIPOS[$tipo]; texto = $nombre; valor = $v; ui = $true })
          }
        }
        if ($prof -lt 30) {
          $hijos = New-Object System.Collections.Generic.List[object]
          $h2 = $TW.GetFirstChild($e)
          while ($h2 -ne $null -and $hijos.Count -lt 400) { $hijos.Add($h2); $h2 = $TW.GetNextSibling($h2) }
          for ($i = $hijos.Count - 1; $i -ge 0; $i--) { $pila.Push(@($hijos[$i], ($prof + 1))) }
        }
      } catch {}
    }
  } catch {}
  # 2) Los textos que se VEN (etiquetas, botones dibujados, celdas), con el OCR de Windows
  foreach ($t in (Leer-Texto-Imagen $bmp)) {
    if ($lista.Count -ge 260) { break }
    $cx = $t.x + $t.w / 2; $cy = $t.y + $t.h / 2
    $dentro = $false
    foreach ($m in $lista) { if ($m.ui -and $m.texto -and $cx -ge $m.x -and $cx -le ($m.x + $m.w) -and $cy -ge $m.y -and $cy -le ($m.y + $m.h)) { $dentro = $true; break } }
    if (-not $dentro) { $lista.Add(@{ x = $t.x; y = $t.y; w = $t.w; h = $t.h; tipo = "texto"; texto = $t.texto; valor = ""; ui = $false }) }
  }
  $n = 0
  $lineas = New-Object System.Collections.Generic.List[string]
  foreach ($m in ($lista | Sort-Object { [int]($_.y / 12) }, { $_.x })) {
    $n++
    $m.n = $n
    $m.sx = [int]($rc.Left + $m.x + $m.w / 2); $m.sy = [int]($rc.Top + $m.y + $m.h / 2)
    $script:Marcas[$n] = $m
    $l = "M$n $($m.tipo) «$($m.texto)»"
    if ($m.valor -and $m.valor -ne $m.texto) { $l += " = `"$($m.valor)`"" }
    $lineas.Add($l)
  }
  return $lineas
}

function Dibujar-Marcas($bmp, [double]$k) {
  if (-not $script:Marcas -or $script:Marcas.Count -eq 0) { return }
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $fuente = New-Object System.Drawing.Font "Arial", 7, ([System.Drawing.FontStyle]::Bold)
  $blanco = [System.Drawing.Brushes]::White
  foreach ($m in $script:Marcas.Values) {
    $col = if ($m.ui) { [System.Drawing.Color]::FromArgb(220, 30, 90, 230) } else { [System.Drawing.Color]::FromArgb(220, 230, 110, 0) }
    $lapiz = New-Object System.Drawing.Pen $col, 1
    $x = [float]($m.x * $k); $y = [float]($m.y * $k)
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

function Ver-Pantalla {
  $h = Objetivo
  if ([W32]::IsIconic($h)) { [W32]::ShowWindow($h, 9) | Out-Null; Start-Sleep -Milliseconds 300 }
  $rc = New-Object W32+RECT
  [W32]::GetWindowRect($h, [ref]$rc) | Out-Null
  $w = $rc.Right - $rc.Left; $al = $rc.Bottom - $rc.Top
  if ($w -lt 10 -or $al -lt 10) { throw "La ventana de trabajo no está visible." }
  $bmp = New-Object System.Drawing.Bitmap $w, $al
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  # PrintWindow fotografía la ventana aunque esté detrás de otras: no se le quita la pantalla al usuario
  $hdc = $g.GetHdc()
  $ok = [W32]::PrintWindow($h, $hdc, 2)
  $g.ReleaseHdc($hdc)
  if (-not $ok) { $g.CopyFromScreen($rc.Left, $rc.Top, 0, 0, $bmp.Size) }
  $g.Dispose()
  $lineasMarcas = @()
  try { $lineasMarcas = Poner-Marcas $h $rc $bmp } catch { $script:Marcas = @{} }
  $k = [Math]::Min(1.0, 1600.0 / [Math]::Max($w, $al))
  if ($k -lt 1.0) {
    $peq = New-Object System.Drawing.Bitmap ([int]($w * $k)), ([int]($al * $k))
    $g2 = [System.Drawing.Graphics]::FromImage($peq)
    $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g2.DrawImage($bmp, 0, 0, $peq.Width, $peq.Height)
    $g2.Dispose(); $bmp.Dispose(); $bmp = $peq
  }
  # Cuadrícula tenue cada 100 px con números: ayuda a la IA a dar coordenadas exactas para clic_posicion
  $gr = [System.Drawing.Graphics]::FromImage($bmp)
  $lapiz = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(60, 255, 0, 160)), 1
  $fuente = New-Object System.Drawing.Font "Arial", 9
  $pincel = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(170, 200, 0, 120))
  for ($gx = 100; $gx -lt $bmp.Width; $gx += 100) { $gr.DrawLine($lapiz, $gx, 0, $gx, $bmp.Height); $gr.DrawString("$gx", $fuente, $pincel, $gx + 2, 2) }
  for ($gy = 100; $gy -lt $bmp.Height; $gy += 100) { $gr.DrawLine($lapiz, 0, $gy, $bmp.Width, $gy); $gr.DrawString("$gy", $fuente, $pincel, 2, $gy + 2) }
  $gr.Dispose(); $lapiz.Dispose(); $fuente.Dispose(); $pincel.Dispose()
  Dibujar-Marcas $bmp $k
  $script:Captura = @{ h = $h; x = $rc.Left; y = $rc.Top; k = $k; w = $bmp.Width; al = $bmp.Height }
  $ms = New-Object System.IO.MemoryStream
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
  $par = New-Object System.Drawing.Imaging.EncoderParameters 1
  $par.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 80L
  $bmp.Save($ms, $codec, $par)
  $bmp.Dispose()
  $b64 = [Convert]::ToBase64String($ms.ToArray())
  $marcasTxt = ""
  if ($lineasMarcas.Count) {
    $marcasTxt = ($lineasMarcas -join "`n")
    if ($marcasTxt.Length -gt 9000) { $marcasTxt = $marcasTxt.Substring(0, 9000) + "`n[…más marcas]" }
    $marcasTxt = "`nMarcas de esta captura (número en la imagen; azul = elemento del programa, naranja = texto leído). Para pulsar, usa marca=N; un campo vacío suele estar justo a la derecha o debajo de su etiqueta:`n" + $marcasTxt
  }
  return @{ salida = "Captura de «$(Nombre-Ventana $h)» adjunta a continuación ($($script:Captura.w)×$($script:Captura.al) px, cuadrícula cada 100 px)." + $marcasTxt; marcas = $marcasTxt; imagen = "data:image/jpeg;base64,$b64" }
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
    switch ($o.accion) {
      'listar_ventanas' { $res = @{ salida = (Listar-Ventanas) } }
      'activar_ventana' { $res = @{ salida = (Activar-Ventana $a.id) } }
      'abrir_programa'  { $res = @{ salida = (Abrir-Programa ([string]$a.nombre)) } }
      'leer_ventana'    { $res = Leer-Ventana }
      'clic'            { $res = @{ salida = (Clic $a.ref $false) } }
      'doble_clic'      { $res = @{ salida = (Clic $a.ref $true) } }
      'escribir'        { $res = @{ salida = (Escribir $a.ref ([string]$a.texto) ([bool]$a.borrar)) } }
      'pulsar_tecla'    { $res = @{ salida = (Pulsar-Tecla ([string]$a.tecla)) } }
      'desplazar'       { $res = @{ salida = (Desplazar ([string]$a.direccion) $a.ref) } }
      'ventana_trabajo' { $res = @{ salida = (Nombre-Ventana (Objetivo)) } }
      'ver_pantalla'    { $res = Ver-Pantalla }
      'clic_posicion'   { $res = @{ salida = (Clic-Posicion $a.x $a.y ([bool]$a.doble) ([bool]$a.derecho) $a.marca) } }
      'teclear'         { $res = @{ salida = (Teclear ([string]$a.texto)) } }
      'muestra'         { $res = Muestra ([bool]$a.imagen) }
      default { throw "Acción desconocida: $($o.accion)" }
    }
    $res.id = $id; $res.ok = $true
  } catch {
    $res = @{ id = $id; ok = $false; error = $_.Exception.Message }
  }
  Escribir-Respuesta $res
}
