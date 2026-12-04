// 👁️ Modo aprendiz: el operador te observa trabajar (solo si lo enciendes) para descubrir qué te puede quitar.
// Cada minuto anota QUÉ programa y QUÉ ventana tienes delante (nombre y título). Nada más:
// ni teclas, ni capturas, ni contenido. Se guarda solo en este ordenador y se puede borrar.
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const CADA_MS = 60 * 1000;
const DIAS = 14;

// Ventanas que no se anotan nunca (contraseñas, banca, privado)
const PRIVADO = /contraseñ|password|incógnito|incognito|privad|1password|bitwarden|keychain|llaveros|banca|bank|bbva|santander|caixa|sabadell|bankinter|ing direct|openbank/i;

function ejecutar(cmd, args, ms = 8000) {
  return new Promise((ok) => execFile(cmd, args, { timeout: ms, windowsHide: true }, (e, out) => ok(e ? "" : String(out || "").trim())));
}

const PS_VENTANA = [
  "Add-Type -Namespace W -Name U -MemberDefinition '[DllImport(\"user32.dll\")] public static extern System.IntPtr GetForegroundWindow(); [DllImport(\"user32.dll\", CharSet=CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr h, System.Text.StringBuilder s, int n); [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint p);';",
  "$h=[W.U]::GetForegroundWindow(); $sb=New-Object System.Text.StringBuilder 512; [void][W.U]::GetWindowText($h,$sb,512); $pid2=0; [void][W.U]::GetWindowThreadProcessId($h,[ref]$pid2);",
  "$p=Get-Process -Id $pid2 -ErrorAction SilentlyContinue; $n= if($p.Description){$p.Description}else{$p.ProcessName}; $n + '|' + $sb.ToString()",
].join(" ");

async function ventanaActiva() {
  let out = "";
  if (process.platform === "darwin") {
    out = await ejecutar("osascript", [
      "-e", 'tell application "System Events"',
      "-e", "set p to first application process whose frontmost is true",
      "-e", "set n to name of p",
      "-e", 'set t to ""',
      "-e", "try",
      "-e", "set t to name of front window of p",
      "-e", "end try",
      "-e", "end tell",
      "-e", 'return n & "|" & t',
    ]);
  } else if (process.platform === "win32") {
    out = await ejecutar("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", PS_VENTANA]);
  }
  const [programa, ...resto] = out.split("|");
  if (!programa) return null;
  return { programa: programa.trim().slice(0, 60), titulo: resto.join("|").trim().slice(0, 120) };
}

class Observador {
  constructor(dir) {
    this.fichero = path.join(dir, "observacion.json");
    this.datos = this.leer();
    this.reloj = null;
    if (this.datos.activo) this.encender();
  }
  leer() { try { return JSON.parse(fs.readFileSync(this.fichero, "utf8")); } catch { return { activo: false, dias: {} }; } }
  guardar() { try { fs.writeFileSync(this.fichero, JSON.stringify(this.datos)); } catch {} }

  encender() {
    this.datos.activo = true;
    this.guardar();
    clearInterval(this.reloj);
    this.reloj = setInterval(() => this.tic(), CADA_MS);
    this.tic();
  }
  apagar() { this.datos.activo = false; clearInterval(this.reloj); this.reloj = null; this.guardar(); }
  borrar() { this.datos.dias = {}; this.guardar(); }

  async tic() {
    const v = await ventanaActiva().catch(() => null);
    if (!v || /YouAI Operator|Electron/i.test(v.programa)) return; // no se anota a sí mismo
    const privado = PRIVADO.test(`${v.programa} ${v.titulo}`);
    const dia = new Date().toLocaleDateString("sv-SE");
    const d = (this.datos.dias[dia] ||= {});
    const clave = `${v.programa}|${privado ? "(privado)" : v.titulo}`;
    d[clave] = (d[clave] || 0) + 1; // minutos
    // Solo los últimos días
    const dias = Object.keys(this.datos.dias).sort();
    while (dias.length > DIAS) delete this.datos.dias[dias.shift()];
    this.guardar();
  }

  // Resumen: minutos por programa y las ventanas más repetidas
  resumen() {
    const porPrograma = {};
    const porVentana = {};
    let total = 0;
    for (const d of Object.values(this.datos.dias)) for (const [clave, min] of Object.entries(d)) {
      const [prog, titulo] = clave.split("|");
      porPrograma[prog] = (porPrograma[prog] || 0) + min;
      porVentana[clave] = (porVentana[clave] || 0) + min;
      total += min;
      void titulo;
    }
    const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);
    return {
      activo: !!this.datos.activo,
      dias: Object.keys(this.datos.dias).length,
      minutos: total,
      programas: top(porPrograma, 15).map(([nombre, min]) => ({ nombre, min })),
      ventanas: top(porVentana, 60).map(([clave, min]) => { const [programa, titulo] = clave.split("|"); return { programa, titulo, min }; }),
    };
  }
}

module.exports = { Observador };
