// ═══════════════════════════════════════════════════════════════════════════
// DropRAG Desktop — proceso principal (Electron)
// Ventana del chat a la derecha de la pantalla + ejecutor de acciones en Windows.
// El "cerebro" es el mismo de la extensión: la Cloud Function agenteNavegadorPaso
// con entorno: "escritorio".
// ═══════════════════════════════════════════════════════════════════════════
const { app, BrowserWindow, ipcMain, safeStorage, screen, shell, systemPreferences, Notification, dialog, powerSaveBlocker, session, powerMonitor } = require("electron");
const path = require("path");
const fs = require("fs");
const http = require("http");
const crypto = require("crypto");
const acciones = require("./executor");
const CFG = require("./config");
const { Operador } = require("./operador");
const demo = require("./demo");
const { reconocer } = require("./reconocer");
const { Observador } = require("./observador");
let observador = null;
const { IDS_EXTENSION } = require("./executor/puente-navegador");

let win = null;

if (!app.requestSingleInstanceLock()) {
  console.log("YouAI Operator ya está abierta: se trae al frente la ventana que ya tenías. Si quieres cargar una versión nueva, ciérrala antes (Cmd+Q / Alt+F4).");
  app.quit();
}
app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function crearVentana() {
  const { workArea } = screen.getPrimaryDisplay();
  const ancho = 440;
  win = new BrowserWindow({
    icon: path.join(__dirname, "build", "icon.png"),
    width: ancho,
    height: workArea.height,
    x: workArea.x + workArea.width - ancho,
    y: workArea.y,
    minWidth: 360,
    title: "YouAI Operator",
    alwaysOnTop: true,
    backgroundColor: "#0b0d12",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, "renderer", "index.html"));

  // Los enlaces del chat se abren en el navegador del usuario; la ventana no navega a ningún sitio
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());

  // El ejecutor necesita saber cuál es nuestra ventana para no tocarla nunca
  const h = win.getNativeWindowHandle();
  const propia = h.length >= 8 ? h.readBigUInt64LE(0).toString() : String(h.readUInt32LE(0));
  acciones.iniciar(propia);

  win.on("closed", () => { win = null; });
}

// ── Sesión de DropRAG guardada cifrada con el llavero del sistema ───────────
const ficheroSesion = () => path.join(app.getPath("userData"), "sesion.bin");

ipcMain.handle("sesion:leer", () => {
  try {
    const buf = fs.readFileSync(ficheroSesion());
    const txt = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString("utf8");
    return JSON.parse(txt);
  } catch {
    return null;
  }
});
function guardarSesion(s) {
  const txt = JSON.stringify(s);
  const buf = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(txt) : Buffer.from(txt, "utf8");
  fs.writeFileSync(ficheroSesion(), buf);
}
ipcMain.handle("sesion:guardar", (_e, s) => { guardarSesion(s); return true; });

// ── Entrar con el navegador (Google o cualquier método de youaioperator.com) ───────
// La app escucha un momento en 127.0.0.1, abre youaioperator.com/escritorio/conectar en el navegador,
// el usuario entra como siempre y la web devuelve un token de un solo uso que aquí se canjea.
const WEB = CFG.webBase || "https://youaioperator.com";
let loginEnCurso = null;

function paginaRespuesta(titulo, texto, ok) {
  return `<!doctype html><meta charset="utf-8"><title>YouAI Operator</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0c0d11;color:#e8e9ee;font:16px -apple-system,Segoe UI,sans-serif">
<div style="text-align:center;max-width:420px;padding:32px">
<div style="width:56px;height:56px;margin:0 auto;border-radius:18px;display:grid;place-items:center;background:${ok ? "linear-gradient(135deg,#8b7bff,#5b8cff,#3dc6ff)" : "#7f1d1d"};font-size:26px;color:#fff">${ok ? "✓" : "!"}</div>
<h1 style="font-size:22px;margin:18px 0 6px">${titulo}</h1><p style="color:#a3a7b4;margin:0">${texto}</p></div></body>`;
}

async function canjearToken(customToken) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${CFG.firebaseApiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: customToken, returnSecureToken: true }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d?.error?.message || "No se pudo conectar la cuenta");
  let email = "";
  try {
    const l = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${CFG.firebaseApiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: d.idToken }),
    });
    email = (await l.json())?.users?.[0]?.email || "";
  } catch {}
  return { idToken: d.idToken, refreshToken: d.refreshToken, caduca: Date.now() + Number(d.expiresIn) * 1000, email };
}

// ── Cuenta para el puente con Chrome: token vigente de la app y uid de un token ──
function leerSesionFichero() {
  try {
    const buf = fs.readFileSync(ficheroSesion());
    return JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString("utf8"));
  } catch { return null; }
}
async function tokenApp() {
  const s = leerSesionFichero();
  if (!s) throw new Error("Sin sesión");
  if (Date.now() < s.caduca - 60000) return s.idToken;
  const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${CFG.firebaseApiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(s.refreshToken)}`,
  });
  const d = await r.json();
  if (!r.ok) throw new Error("Sesión caducada");
  guardarSesion({ ...s, idToken: d.id_token, refreshToken: d.refresh_token, caduca: Date.now() + Number(d.expires_in) * 1000 });
  return d.id_token;
}
const cacheUid = new Map();
async function uidDeToken(idToken) {
  if (cacheUid.has(idToken)) return cacheUid.get(idToken);
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${CFG.firebaseApiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  const uid = r.ok ? (await r.json())?.users?.[0]?.localId || "" : "";
  if (uid) { if (cacheUid.size > 50) cacheUid.clear(); cacheUid.set(idToken, uid); }
  return uid;
}

// ── HISTORIAL DE CONVERSACIONES (en este ordenador, cifrado con el llavero del sistema) ──
const dirConv = () => path.join(app.getPath("userData"), "conversaciones");
const MAX_CONV = 100;
const cifrar = (obj) => { const t = JSON.stringify(obj); return safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(t) : Buffer.from(t, "utf8"); };
const descifrar = (buf) => JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString("utf8"));
const idValidoConv = (id) => typeof id === "string" && /^[a-z0-9]{6,30}$/.test(id);
function leerIndice() {
  try { return descifrar(fs.readFileSync(path.join(dirConv(), "indice.bin"))); } catch { return []; }
}
function guardarIndice(lista) {
  fs.mkdirSync(dirConv(), { recursive: true });
  fs.writeFileSync(path.join(dirConv(), "indice.bin"), cifrar(lista));
}
ipcMain.handle("conv:listar", () => leerIndice());
ipcMain.handle("conv:leer", (_e, id) => {
  if (!idValidoConv(id)) return null;
  try { return descifrar(fs.readFileSync(path.join(dirConv(), `${id}.bin`))); } catch { return null; }
});
ipcMain.handle("conv:guardar", (_e, c) => {
  if (!c || !idValidoConv(c.id)) return false;
  fs.mkdirSync(dirConv(), { recursive: true });
  fs.writeFileSync(path.join(dirConv(), `${c.id}.bin`), cifrar({ historial: c.historial || [], html: String(c.html || "") }));
  let lista = leerIndice().filter((x) => x.id !== c.id);
  lista.unshift({ id: c.id, titulo: String(c.titulo || "Conversación").slice(0, 80), actualizado: Date.now() });
  for (const viejo of lista.slice(MAX_CONV)) { try { fs.unlinkSync(path.join(dirConv(), `${viejo.id}.bin`)); } catch {} }
  guardarIndice(lista.slice(0, MAX_CONV));
  return true;
});
ipcMain.handle("conv:borrar", (_e, id) => {
  if (!idValidoConv(id)) return false;
  try { fs.unlinkSync(path.join(dirConv(), `${id}.bin`)); } catch {}
  guardarIndice(leerIndice().filter((x) => x.id !== id));
  return true;
});

// ── MODO "ENSÉÑAME": se graba lo que hace el usuario para convertirlo en tarea guardada ──
let grabacion = null;
const MAX_IMAGENES_GRAB = 15;
const MAX_MIN_GRAB = 20;

ipcMain.handle("grabar:empezar", () => {
  if (grabacion) return true;
  grabacion = { inicio: Date.now(), eventos: [], imagenes: [], ultimaClave: "", ultimaVentana: "", ultimaImagen: 0, ocupado: false };
  grabacion.temporizador = setInterval(async () => {
    const g = grabacion;
    if (!g || g.ocupado) return;
    if (Date.now() - g.inicio > MAX_MIN_GRAB * 60000) { win?.webContents.send("grabar:limite"); return; }
    g.ocupado = true;
    try {
      const cambioVentana = (m) => m && m.ventana !== g.ultimaVentana;
      // Primero sin imagen (rápido); con imagen solo si cambió la ventana o hace >8 s de la última
      let m = await acciones.muestraGrabacion(false);
      if (!m || m.propia) return;
      const quiereImagen = g.imagenes.length < MAX_IMAGENES_GRAB && (cambioVentana(m) || Date.now() - g.ultimaImagen > 8000);
      const clave = `${m.proceso}|${m.ventana}|${m.foco?.tipo}|${m.foco?.nombre}|${m.foco?.valor}`;
      if (clave === g.ultimaClave && !quiereImagen) return;
      if (quiereImagen) {
        const conImg = await acciones.muestraGrabacion(true);
        if (conImg?.imagen) {
          g.imagenes.push({ seg: Math.round((Date.now() - g.inicio) / 1000), ventana: m.ventana, imagen: conImg.imagen });
          g.ultimaImagen = Date.now();
        }
      }
      if (clave !== g.ultimaClave) {
        g.ultimaClave = clave;
        g.ultimaVentana = m.ventana;
        g.eventos.push({ seg: Math.round((Date.now() - g.inicio) / 1000), programa: m.proceso, ventana: m.ventana, foco: m.foco || {} });
        if (g.eventos.length > 400) g.eventos.shift();
        win?.webContents.send("grabar:pasos", g.eventos.length);
      }
    } finally {
      if (grabacion) grabacion.ocupado = false;
    }
  }, 2000);
  return true;
});

ipcMain.handle("grabar:terminar", (_e, cancelar) => {
  const g = grabacion;
  grabacion = null;
  if (!g) return null;
  clearInterval(g.temporizador);
  if (cancelar) return null;
  return { segundos: Math.round((Date.now() - g.inicio) / 1000), eventos: g.eventos, imagenes: g.imagenes };
});

// ── OPERADOR: carpetas vigiladas, agenda, dudas y parte del día ─────────────
let operador = null;
let bloqueoSueno = null;
const colaOperador = [];
function avisar(titulo, cuerpo) {
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: titulo, body: String(cuerpo || "").slice(0, 220), silent: false });
    n.on("click", () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
    n.show();
  } catch {}
}
function mantenerDespierto() {
  // Con el operador activo, el ordenador no se suspende solo (la pantalla sí puede apagarse)
  const quiere = !!operador?.cfg.activo;
  if (quiere && bloqueoSueno === null) bloqueoSueno = powerSaveBlocker.start("prevent-app-suspension");
  if (!quiere && bloqueoSueno !== null) { powerSaveBlocker.stop(bloqueoSueno); bloqueoSueno = null; }
}
function iniciarOperador() {
  operador = new Operador(app.getPath("userData"));
  observador = new Observador(app.getPath("userData"));
  operador.on("tarea", (t) => {
    colaOperador.push(t);
    operador.anotar({ id: t.id, regla: t.regla, motivo: t.motivo, estado: "en cola" });
    win?.webContents.send("operador:hay", colaOperador.length);
  });
  operador.on("parte", (p) => {
    win?.webContents.send("operador:parte", p);
    avisar("Parte del día · DropRAG", `${p.hechas.length} tareas hechas · ${p.dudas.length} dudas pendientes${p.errores.length ? ` · ${p.errores.length} con error` : ""}`);
  });
  operador.on("aviso", (t) => { win?.webContents.send("operador:aviso", t); avisar("DropRAG Operador", t); });
  operador.iniciar();
  mantenerDespierto();
}
ipcMain.handle("operador:estado", () => ({ ...operador.estado(), cola: colaOperador.length }));
ipcMain.handle("operador:activar", (_e, v) => { const r = operador.activar(v); mantenerDespierto(); return r; });
ipcMain.handle("operador:regla", (_e, r) => operador.guardarRegla(r));
ipcMain.handle("operador:borrar", (_e, id) => operador.borrarRegla(String(id)));
ipcMain.handle("operador:anotar", (_e, e) => { const r = operador.anotar(e || {}); try { conta?.anotado?.(e); } catch (x) { console.warn("🤖 aplifisa:", x.message); } return r; });
ipcMain.handle("operador:parteHora", (_e, h) => operador.ponerParte(String(h || "")));
ipcMain.handle("operador:parte", () => operador.parte());
ipcMain.handle("operador:siguiente", () => colaOperador.shift() || null);
ipcMain.handle("operador:aviso", (_e, titulo, cuerpo) => { avisar(String(titulo || "DropRAG"), String(cuerpo || "")); return true; });
ipcMain.handle("operador:elegirCarpeta", async () => {
  const r = await dialog.showOpenDialog(win, { title: "Carpeta que vigilará el operador", properties: ["openDirectory"] });
  return r.canceled ? null : r.filePaths[0];
});

// 🧹 Empezar de cero: borra lo que el operador sabe y ha hecho EN ESTE ORDENADOR
// (reglas, registro, observación, conversaciones). La sesión se mantiene.
// 🛡️ Programas que van «como administrador» (Aplifisa, A3…): YouAI también tiene que ir así para verlos.
// Se marca para que SIEMPRE arranque como administrador y se reinicia ya.
ipcMain.handle("reiniciar-admin", async () => {
  if (process.platform !== "win32") return false;
  const { execFile } = require("child_process");
  const exe = process.execPath;
  if (app.isPackaged) {
    await new Promise((ok) => execFile("reg", ["add", "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers", "/v", exe, "/t", "REG_SZ", "/d", "~ RUNASADMIN", "/f"], () => ok()));
  }
  const args = app.isPackaged ? [] : process.argv.slice(1);
  const lista = args.length ? ` -ArgumentList ${args.map((a) => `'${String(a).replace(/'/g, "''")}'`).join(",")}` : "";
  execFile("powershell.exe", ["-NoProfile", "-Command", `Start-Process -FilePath '${exe.replace(/'/g, "''")}'${lista} -Verb RunAs`], (err) => {
    if (!err) app.exit(0);
  });
  return true;
});

// 🎬 Grabador de recetas (Windows): clics, campos y teclas exactos mientras el usuario enseña una tarea
let grabadorProc = null, grabadorEventos = [], grabadorParada = "";
ipcMain.handle("receta:inicio", () => {
  if (process.platform !== "win32" || grabadorProc) return false;
  const { spawn } = require("child_process");
  const os = require("os");
  grabadorEventos = [];
  grabadorParada = path.join(os.tmpdir(), `youai-parar-${Date.now()}`);
  const script = path.join(__dirname, "executor", "grabador.ps1").replace("app.asar", "app.asar.unpacked");
  let propia = "0";
  try { const b = win.getNativeWindowHandle(); propia = String(b.length >= 8 ? b.readBigUInt64LE(0) : b.readUInt32LE(0)); } catch {}
  grabadorProc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-Parada", grabadorParada, "-PropiaVentana", propia], { windowsHide: true });
  let resto = "";
  grabadorProc.stdout.on("data", (d) => {
    resto += d.toString("utf8");
    const lineas = resto.split(/\r?\n/); resto = lineas.pop();
    for (const l of lineas) { try { const e = JSON.parse(l); if (e.tipo !== "fin") grabadorEventos.push(e); } catch {} }
  });
  grabadorProc.on("exit", () => { grabadorProc = null; });
  return true;
});
ipcMain.handle("receta:fin", async () => {
  if (!grabadorProc) return grabadorEventos.slice(0, 600);
  try { require("fs").writeFileSync(grabadorParada, "1"); } catch {}
  await new Promise((ok) => { const t = setTimeout(() => { try { grabadorProc?.kill(); } catch {} ok(); }, 3000); grabadorProc?.once("exit", () => { clearTimeout(t); ok(); }); });
  try { require("fs").unlinkSync(grabadorParada); } catch {}
  return grabadorEventos.slice(0, 600);
});

ipcMain.handle("reset:local", () => {
  try { observador?.apagar(); } catch {}
  try { operador?.activar(false); } catch {}
  const dir = app.getPath("userData");
  for (const f of ["operador.json", "operador-registro.json", "observacion.json"]) { try { fs.unlinkSync(path.join(dir, f)); } catch {} }
  try { fs.rmSync(path.join(dir, "conversaciones"), { recursive: true, force: true }); } catch {}
  colaOperador.length = 0;
  setTimeout(() => { app.relaunch(); app.exit(0); }, 400);
  return true;
});

// 📎 Cursos y manuales que le pasas para que aprenda (solo se leen, no se suben enteros a ningún sitio)
ipcMain.handle("elegir:documentos", async () => {
  const r = await dialog.showOpenDialog(win, {
    title: "Cursos, manuales o procedimientos para que aprenda",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "Documentos", extensions: ["pdf", "docx", "txt", "md", "xlsx", "csv", "html", "htm"] }],
  });
  return r.canceled ? [] : r.filePaths.slice(0, 10);
});

// ── PRUEBA EN 2 MINUTOS: facturas de ejemplo en Documentos/DropRAG Prueba ──
ipcMain.handle("demo:preparar", () => demo.preparar(app.getPath("documents")));
ipcMain.handle("demo:otraFactura", () => demo.otraFactura(app.getPath("documents")));
ipcMain.handle("demo:abrir", (_e, ruta) => {
  const base = path.join(app.getPath("documents"), "DropRAG Prueba");
  const abs = path.resolve(String(ruta || base));
  if (abs.startsWith(base)) shell.openPath(abs);
  return true;
});

// ── MICRÓFONO: solo para dictar mientras se mantiene pulsado el botón ───────
ipcMain.handle("micro:permiso", async () => {
  if (process.platform !== "darwin") return true;
  try { return await systemPreferences.askForMediaAccess("microphone"); } catch { return false; }
});

ipcMain.handle("navegador:estado", () => acciones.navegadorConectado());
ipcMain.handle("tarea:fin", () => { acciones.finTarea(); return true; });

ipcMain.handle("login:navegador", () => {
  loginEnCurso?.cancelar();
  const estado = crypto.randomBytes(16).toString("hex");
  return new Promise((resolver) => {
    let terminado = false;
    const servidor = http.createServer(async (req, res) => {
      const u = new URL(req.url, "http://127.0.0.1");
      if (u.pathname !== "/callback") { res.writeHead(404); return res.end(); }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      if (terminado || u.searchParams.get("estado") !== estado) {
        res.writeHead(400);
        return res.end(paginaRespuesta("Enlace caducado", "Vuelve a YouAI Operator y pulsa «Continuar con Google» otra vez.", false));
      }
      try {
        const s = await canjearToken(u.searchParams.get("token") || "");
        guardarSesion(s);
        res.writeHead(200);
        res.end(paginaRespuesta("YouAI Operator conectado", `Has entrado como ${s.email || "tu cuenta"}. Ya puedes cerrar esta pestaña y volver a la app.`, true));
        terminar({ ok: true, email: s.email });
        if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
      } catch (e) {
        res.writeHead(500);
        res.end(paginaRespuesta("No se ha podido conectar", String(e?.message || e), false));
        terminar({ ok: false, error: String(e?.message || e) });
      }
    });
    const limite = setTimeout(() => terminar({ ok: false, error: "Se ha agotado el tiempo. Vuelve a intentarlo." }), 5 * 60 * 1000);
    function terminar(r) {
      if (terminado) return;
      terminado = true;
      clearTimeout(limite);
      setTimeout(() => servidor.close(), 1000);
      loginEnCurso = null;
      resolver(r);
    }
    loginEnCurso = { cancelar: () => terminar({ ok: false, cancelado: true }) };
    servidor.on("error", (e) => terminar({ ok: false, error: `No se pudo iniciar la conexión: ${e.message}` }));
    servidor.listen(0, "127.0.0.1", () => {
      const puerto = servidor.address().port;
      shell.openExternal(`${WEB}/escritorio/conectar?puerto=${puerto}&estado=${estado}`).catch(() => terminar({ok:false,error:"No se pudo abrir youaioperator.com. Comprueba el navegador predeterminado."}));
    });
  });
});
ipcMain.handle("login:cancelar", () => { loginEnCurso?.cancelar(); return true; });
ipcMain.handle("sesion:borrar", () => {
  try { fs.unlinkSync(ficheroSesion()); } catch {}
  return true;
});

// 👁️ Modo aprendiz: te observa trabajar (programa y título de la ventana, cada minuto) solo si lo enciendes
ipcMain.handle("observar:estado", () => observador?.resumen() || null);
ipcMain.handle("observar:activar", (_e, v) => { if (v) observador?.encender(); else observador?.apagar(); return observador?.resumen(); });
ipcMain.handle("observar:borrar", () => { observador?.borrar(); return observador?.resumen(); });

// 🔎 Primer día: el operador conoce el ordenador (solo nombres de programas y archivos)
ipcMain.handle("reconocer", async () => {
  let conectado = false;
  try { conectado = !!acciones.navegadorConectado(); } catch {}
  return reconocer({ idsExtension: IDS_EXTENSION, chromeConectado: conectado });
});
// Enlaces externos permitidos (tienda de la extensión, web, descargar Chrome)
ipcMain.handle("abrir:externo", (_e, url) => {
  const u = String(url || "");
  if (/^https:\/\/(chromewebstore\.google\.com|microsoftedge\.microsoft\.com|(www\.)?youaioperator\.com|(www\.)?droprag\.ai|www\.google\.com\/chrome|wa\.me)\//.test(u)) { shell.openExternal(u); return true; }
  return false;
});

ipcMain.handle("config", () => ({
  urlExtension: CFG.urlExtension || "https://youaioperator.com/extension",
  endpoint: CFG.endpoint,
  firebaseApiKey: CFG.firebaseApiKey,
  maxPasos: CFG.maxPasos || 600,
  plataforma: process.platform,
  version: app.getVersion(),
}));

// 🤝 Compartir el ordenador con una persona: si alguien está usando el ratón o el teclado,
// el operador NO le quita el control. Espera a que suelte el ordenador (8 s sin tocar nada) y sigue.
// Lo que no usa pantalla (archivos, Excel, webs por la extensión) lo sigue haciendo mientras tanto.
const ACCIONES_PANTALLA = new Set(["activar_ventana", "abrir_programa", "clic", "doble_clic", "escribir", "pulsar_tecla", "desplazar", "clic_posicion", "teclear", "rellenar_pantalla", "pantalla", "clic_relativo"]);
let ultimaAccionPropia = 0;
const IDLE_LIBRE = 8;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
// 🟣 Control total mientras trabaja (como Claude): borde de color en toda la pantalla y no espera a que
// sueltes el ratón. El usuario recupera el control con «Parar».
let borde = null;
let bandeja = null;
let controlActivo = false; // trabajando con control total (aunque en Windows no se pinte el marco)
function mostrarBorde(si) {
  controlActivo = !!si;
  // Windows: el marco a pantalla completa salia NEGRO y tapaba todo (tambien las capturas de la IA)
  if (process.platform === "win32") si = false;
  if (si) {
    if (borde && !borde.isDestroyed()) return;
    const b = screen.getPrimaryDisplay().bounds;
    borde = new BrowserWindow({
      x: b.x, y: b.y, width: b.width, height: b.height, transparent: true, frame: false, focusable: false,
      skipTaskbar: true, hasShadow: false, resizable: false, movable: false, show: false, alwaysOnTop: true, enableLargerThanScreen: true,
      webPreferences: { sandbox: true },
    });
    borde.setIgnoreMouseEvents(true);
    borde.setAlwaysOnTop(true, "screen-saver");
    try { borde.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch {}
    try { borde.setContentProtection(true); } catch {} // no sale en las capturas que mira la IA
    const html = `<html><body style="margin:0;background:transparent;overflow:hidden">
<div style="position:fixed;inset:0;box-shadow:inset 0 0 60px 18px rgba(124,58,237,.55),inset 0 0 140px 40px rgba(59,130,246,.30);animation:p 2.4s ease-in-out infinite"></div>
<div style="position:fixed;top:10px;left:50%;transform:translateX(-50%);background:#7c3aed;color:#fff;font:600 13px -apple-system,Segoe UI,sans-serif;padding:6px 14px;border-radius:999px;box-shadow:0 4px 14px rgba(0,0,0,.3)">✦ YouAI está trabajando · pulsa ${process.platform === "darwin" ? "⌘+⌥+P" : "Ctrl+Alt+P"} para pararlo</div>
<style>@keyframes p{50%{opacity:.5}}</style></body></html>`;
    borde.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    borde.once("ready-to-show", () => { if (borde && !borde.isDestroyed()) { borde.setBounds(b); borde.showInactive(); } });
    // Icono en la barra (Mac) / bandeja (Windows) mientras trabaja, con «Parar»
    try {
      const { Tray, Menu, nativeImage } = require("electron");
      if (!bandeja) {
        const img = nativeImage.createFromPath(require("path").join(__dirname, "renderer", "icono.png")).resize({ width: 18, height: 18 });
        bandeja = new Tray(img);
        bandeja.setToolTip("YouAI está trabajando");
        bandeja.setContextMenu(Menu.buildFromTemplate([
          { label: "✦ YouAI está trabajando…", enabled: false },
          { label: process.platform === "darwin" ? "Parar (⌘+⌥+P)" : "Parar (Ctrl+Alt+P)", click: () => win?.webContents.send("operador:parar") },
          { label: "Mostrar YouAI", click: () => { win?.show(); win?.focus(); } },
        ]));
      }
    } catch {}
  } else {
    if (borde && !borde.isDestroyed()) borde.close();
    borde = null;
    if (bandeja) { try { bandeja.destroy(); } catch {} bandeja = null; }
  }
}
let controlTotal = CFG.controlTotal !== false;
// El borde nunca se queda colgado: si la app deja de confirmar que sigue trabajando (cuelgue, cierre), se quita solo
let latidoBorde = 0;
// 🛑 Botón de pánico del teclado: Ctrl+Alt+P (o la tecla Pausa) para la tarea al instante, esté donde esté la ventana
function atajoParar(si) {
  try {
    const { globalShortcut } = require("electron");
    for (const k of ["CommandOrControl+Alt+P", "Pause"]) {
      if (si && !globalShortcut.isRegistered(k)) globalShortcut.register(k, () => { win?.webContents.send("operador:parar"); win?.show(); });
      if (!si && globalShortcut.isRegistered(k)) globalShortcut.unregister(k);
    }
  } catch {}
}
let ocupadoOperador = false; // ¿hay una tarea en marcha? (para no actualizar a mitad de trabajo)
ipcMain.handle("trabajando", (_e, si) => {
  latidoBorde = Date.now(); atajoParar(!!si); mostrarBorde(!!si && controlTotal);
  ocupadoOperador = !!si;
  if (!si) setTimeout(() => instalarSiLibre(), 5000); // acaba de terminar: si hay versión nueva, se instala ya
  return controlTotal;
});
ipcMain.handle("trabajando:latido", () => { latidoBorde = Date.now(); return true; });
setInterval(() => { if (borde && Date.now() - latidoBorde > 90000) mostrarBorde(false); }, 15000);
app.on("before-quit", () => { try { mostrarBorde(false); } catch {} });
ipcMain.handle("control-total", (_e, v) => { if (typeof v === "boolean") controlTotal = v; return controlTotal; });

// ■ PARAR: el usuario ha pulsado parar → se corta la espera y no se hace ninguna acción más hasta la siguiente tarea
let detenido = false;
ipcMain.handle("parar", (_e, v) => { detenido = v !== false; return detenido; });
async function esperarOrdenadorLibre() {
  if (controlActivo || (borde && !borde.isDestroyed())) return; // con control total no se espera: trabaja seguido
  let avisado = false;
  const inicio = Date.now();
  for (;;) {
    if (detenido) return;
    const idle = powerMonitor.getSystemIdleTime(); // segundos sin tocar ratón ni teclado
    const tocadoPorPersona = idle < IDLE_LIBRE && Date.now() - ultimaAccionPropia > (idle + 2) * 1000;
    if (!tocadoPorPersona) break;
    if (!avisado) { avisado = true; win?.webContents.send("operador:esperando", true); }
    if (Date.now() - inicio > 30 * 60 * 1000) break; // tras 30 min, sigue (lo normal: ya se ha ido)
    await esperar(2000);
  }
  if (avisado) win?.webContents.send("operador:esperando", false);
}
let compartir = true; // se puede desactivar (ordenador dedicado al operador)
ipcMain.handle("compartir", (_e, v) => { if (typeof v === "boolean") compartir = v; return compartir; });
ipcMain.handle("accion", async (_e, nombre, args, opciones) => {
  const n = String(nombre);
  if (detenido && ACCIONES_PANTALLA.has(n)) return { pasos: [], salida: "Parado por el usuario." };
  if (compartir && ACCIONES_PANTALLA.has(n)) await esperarOrdenadorLibre();
  if (detenido && ACCIONES_PANTALLA.has(n)) return { pasos: [], salida: "Parado por el usuario." };
  // Mientras hace clic, nuestra ventana deja pasar el ratón y no se queda encima de todo:
  // si la app tapa el programa (p. ej. con «Siempre visible»), los clics irían a la app y no al programa
  const pantalla = ACCIONES_PANTALLA.has(n) && win && !win.isDestroyed();
  const encima = pantalla && win.isAlwaysOnTop();
  if (pantalla) { win.setIgnoreMouseEvents(true); if (encima) win.setAlwaysOnTop(false); }
  const tAccion = Date.now();
  let infoCaptura = "";
  try {
    const resultado = await acciones.ejecutarAccion(n, args || {}, opciones || {});
    if (n === "captura_pantalla") infoCaptura = resultado.contexto?.split("\n")[0] || (resultado.imagen ? "OK" : "sin imagen");
    return resultado;
  }
  finally {
    // ⏱️ Tiempos de cada acción (para saber dónde se va el tiempo): userData/tiempos.log, solo nombre y ms
    try { require("fs").appendFileSync(path.join(app.getPath("userData"), "tiempos.log"), `${new Date().toISOString()} ${n}${n === "pantalla" ? ":" + String(args?.accion?.type || "") : ""} ${Date.now() - tAccion}ms ${infoCaptura}\n`); } catch {}
    if (ACCIONES_PANTALLA.has(n)) ultimaAccionPropia = Date.now();
    if (pantalla && !win.isDestroyed()) { win.setIgnoreMouseEvents(false); if (encima) win.setAlwaysOnTop(true); }
  }
});

// ⚡ MODO DIRECTO: el programa que el usuario estaba usando justo antes de pulsar en la app
ipcMain.handle("directo:anterior", () => new Promise((ok) => {
  if (process.platform !== "darwin") return ok(null);
  const { execFile } = require("child_process");
  execFile("lsappinfo", ["visibleProcessList"], { timeout: 3000 }, async (err, so) => {
    if (err) return ok(null);
    const asns = String(so).match(/ASN:0x[0-9a-f]+-0x[0-9a-f]+/gi) || [];
    for (const asn of asns.slice(0, 8)) {
      const info = await new Promise((r) => execFile("lsappinfo", ["info", "-only", "pid", "-only", "name", asn], { timeout: 2000 }, (_e, o) => r(String(o || ""))));
      const pid = Number((info.match(/"pid"=(\d+)/) || [])[1]);
      const nombre = (info.match(/"LSDisplayName"="([^"]*)"/) || [])[1] || "";
      if (pid && pid !== process.pid) return ok({ pid, nombre });
    }
    ok(null);
  });
}));
ipcMain.handle("encima", (_e, valor) => { win?.setAlwaysOnTop(!!valor); return !!valor; });

// 🔲 MODO MINI: mientras trabaja, la app se esconde y queda un cuadradito en la esquina (con ■ para parar y ⤢ para verla),
// así se ve el programa en el que trabaja. Al terminar (o si pregunta algo) vuelve la ventana normal.
let burbuja = null;
function crearBurbuja() {
  if (burbuja && !burbuja.isDestroyed()) return burbuja;
  const { workArea } = screen.getDisplayMatching(win.getBounds());
  const W = 360, H = 170;
  burbuja = new BrowserWindow({
    width: W, height: H, x: workArea.x + workArea.width - W - 14, y: workArea.y + workArea.height - H - 14,
    frame: false, transparent: true, resizable: false, movable: true, skipTaskbar: true, hasShadow: false,
    alwaysOnTop: true, show: false, fullscreenable: false, focusable: false, webPreferences: { sandbox: true },
  });
  burbuja.setAlwaysOnTop(true, "screen-saver");
  try { burbuja.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch {}
  try { burbuja.setContentProtection(true); } catch {} // no sale en las capturas que mira la IA
  // Panel de trabajo: qué está haciendo ahora (últimos pasos), cuánto lleva, y Parar / Ver la app
  const html = `<html><body style="margin:0;background:transparent;overflow:hidden;font:13px -apple-system,Segoe UI,sans-serif;color:#e5e7eb;-webkit-user-select:none">
<div style="position:fixed;inset:6px;border-radius:16px;background:rgba(11,13,18,.94);border:2px solid #7c3aed;box-shadow:0 8px 24px rgba(0,0,0,.5);display:flex;flex-direction:column;padding:10px 12px;gap:6px;-webkit-app-region:drag">
  <div style="display:flex;align-items:center;gap:8px">
    <div style="width:14px;height:14px;border-radius:50%;border:2.5px solid #3b3f5c;border-top-color:#a78bfa;animation:g .9s linear infinite"></div>
    <b style="flex:1">YouAI está trabajando</b><span id="t" style="color:#9ca3af;font-size:12px">0:00</span>
  </div>
  <div id="pasos" style="flex:1;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-end;gap:2px;font-size:12px;line-height:1.35"></div>
  <div style="display:flex;gap:8px;-webkit-app-region:no-drag">
    <a href="youai:parar" style="flex:1;height:26px;border-radius:8px;background:#ef4444;color:#fff;text-decoration:none;display:flex;align-items:center;justify-content:center;font-weight:600">■ Parar</a>
    <a href="youai:ver" style="flex:1;height:26px;border-radius:8px;background:#2a2e45;color:#fff;text-decoration:none;display:flex;align-items:center;justify-content:center">⤢ Ver la app</a>
  </div>
</div><style>@keyframes g{to{transform:rotate(360deg)}}#pasos div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#9ca3af}#pasos div:last-child{color:#fff}</style>
<script>window.t0=Date.now();window.reset=()=>{window.t0=Date.now();document.getElementById("pasos").innerHTML=""};setInterval(()=>{const s=Math.floor((Date.now()-window.t0)/1000);document.getElementById("t").textContent=Math.floor(s/60)+":"+String(s%60).padStart(2,"0")},1000);
window.paso=(x)=>{const p=document.getElementById("pasos");const d=document.createElement("div");d.textContent=x;p.appendChild(d);while(p.children.length>4)p.firstChild.remove();};</script></body></html>`;
  burbuja.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  burbuja.webContents.on("will-navigate", (e, url) => {
    e.preventDefault();
    if (url === "youai:parar") win?.webContents.send("operador:parar");
    if (url === "youai:ver") mini(false);
  });
  burbuja.on("closed", () => { burbuja = null; });
  return burbuja;
}
function mini(v) {
  if (!win || win.isDestroyed()) return false;
  if (v) {
    win.webContents.setBackgroundThrottling(false); // escondida tiene que seguir trabajando a la misma velocidad
    const b = crearBurbuja();
    const mostrar = () => { if (b.isDestroyed()) return; if (!b.isVisible()) b.webContents.executeJavaScript("window.reset&&window.reset()").catch(() => {}); b.showInactive(); };
    b.webContents.isLoading() ? b.once("ready-to-show", mostrar) : mostrar();
    win.hide();
  } else {
    if (burbuja && !burbuja.isDestroyed()) burbuja.hide();
    win.showInactive?.(); win.show();
  }
  return !!v;
}
ipcMain.handle("mini", (_e, v) => mini(!!v));
// Cada paso que pinta la app se ve también en el panel pequeño
ipcMain.on("mini-paso", (_e, texto) => {
  if (!burbuja || burbuja.isDestroyed() || !burbuja.isVisible()) return;
  burbuja.webContents.executeJavaScript(`window.paso && window.paso(${JSON.stringify(String(texto || "").slice(0, 160))})`).catch(() => {});
});

// En Mac, controlar otros programas necesita el permiso de Accesibilidad: macOS lo pide aquí
ipcMain.handle("permisos", (_e, preguntar = true) => {
  if (process.platform !== "darwin") return { accesibilidad: true };
  return { accesibilidad: systemPreferences.isTrustedAccessibilityClient(!!preguntar), app: app.isPackaged ? "YouAI Operator" : "Electron" };
});
// Abre directamente Ajustes del Sistema › Privacidad y seguridad › Accesibilidad
ipcMain.handle("abrir:accesibilidad", () => {
  if (process.platform === "darwin") shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility");
  return true;
});

// 🔄 SE ACTUALIZA SOLO: busca versión nueva al abrir y cada 4 h, la descarga en segundo plano y se instala
// en cuanto no está trabajando (lo aprendido y la cuenta se conservan). En Mac (sin firma) avisa con el enlace.
let actualizacionLista = null;
let instalarYa = null;
// Instala la versión ya descargada si el operador no está con una tarea (si lo está, espera a que acabe)
function instalarSiLibre() {
  if (!actualizacionLista || !instalarYa) return;
  if (ocupadoOperador && Date.now() - latidoBorde < 120000) return;
  console.log("🔄 Instalando la versión", actualizacionLista);
  instalarYa();
}
function actualizaciones() {
  if (!app.isPackaged) return;
  let autoUpdater;
  try { ({ autoUpdater } = require("electron-updater")); } catch { return; }
  const enWindows = process.platform === "win32";
  autoUpdater.autoDownload = enWindows;
  autoUpdater.autoInstallOnAppQuit = enWindows;
  autoUpdater.on("update-available", (i) => { if (!enWindows) win?.webContents.send("actualizacion:mac", i?.version || ""); });
  autoUpdater.on("update-downloaded", (i) => {
    actualizacionLista = i?.version || "nueva";
    win?.webContents.send("actualizacion:lista", actualizacionLista);
    // 🔄 Se instala SOLA en cuanto no está trabajando (sin desinstalar ni cerrar a mano). Se vuelve a abrir sola.
    setTimeout(() => instalarSiLibre(), 15000);
  });
  instalarYa = () => { try { mostrarBorde(false); } catch {} autoUpdater.quitAndInstall(true, true); };
  autoUpdater.on("error", (e) => console.warn("🔄 actualización:", String(e?.message || e).slice(0, 200)));
  const buscar = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(buscar, 20000);
  setInterval(buscar, 3600 * 1000);
  setInterval(() => instalarSiLibre(), 60 * 1000);
  ipcMain.handle("actualizacion:instalar", () => { if (actualizacionLista) { try { mostrarBorde(false); } catch {} autoUpdater.quitAndInstall(true, true); } return !!actualizacionLista; });
}
app.whenReady().then(() => actualizaciones());
// 🔐 PERMISOS DE MAC sin líos: la app se apunta sola en las listas (Accesibilidad y Grabación de pantalla) y,
// en cuanto el usuario activa el interruptor, se reinicia sola para que macOS se lo aplique (si no está trabajando).
app.whenReady().then(() => {
  if (process.platform !== "darwin" || !app.isPackaged) return;
  const ax = () => { try { return systemPreferences.isTrustedAccessibilityClient(false); } catch { return true; } };
  const pant = () => { try { return systemPreferences.getMediaAccessStatus("screen") === "granted"; } catch { return true; } };
  let tenia = { ax: ax(), pant: pant() };
  if (tenia.ax && tenia.pant) return;
  setTimeout(async () => {
    // Pedir el permiso hace que macOS meta «YouAI Operator» en la lista (apagado): el usuario solo tiene que encenderlo
    if (!tenia.ax) { try { systemPreferences.isTrustedAccessibilityClient(true); } catch {} }
    if (!tenia.pant) { try { await require("electron").desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } }); } catch {} }
  }, 2500);
  const t = setInterval(() => {
    const ahora = { ax: ax(), pant: pant() };
    const nuevo = (!tenia.ax && ahora.ax) || (!tenia.pant && ahora.pant);
    tenia = { ax: tenia.ax || ahora.ax, pant: tenia.pant || ahora.pant };
    if (nuevo) reiniciarPorPermiso = true;
    if (reiniciarPorPermiso && !ocupadoOperador) {
      clearInterval(t);
      try { new Notification({ title: "YouAI Operator", body: "Permiso activado. Me reinicio para aplicarlo." }).show(); } catch {}
      setTimeout(() => { app.relaunch(); app.exit(0); }, 1200);
    } else if (tenia.ax && tenia.pant && !reiniciarPorPermiso) clearInterval(t);
  }, 2000);
});
let reiniciarPorPermiso = false;
// 📂 YouAI Contabilidad: si este ordenador es el mini PC de una gestoría, sube solo los documentos nuevos de su carpeta
// 🤖 Contabilidad: además de subir/archivar, las órdenes ▶️ del panel se convierten en tareas del operador (clics en Aplifisa)
let conta = null;
app.whenReady().then(() => { try { conta = require("./contabilidad").iniciar({ tokenApp, userData: app.getPath("userData"), encolar: (t) => operador?.emit("tarea", t) }); } catch (e) { console.warn("📂 contabilidad:", e.message); } });

app.whenReady().then(() => { if (process.platform === "darwin" && !app.isPackaged) { try { app.dock.setIcon(path.join(__dirname, "build", "icon.png")); } catch {} } });
app.whenReady().then(() => {
  // Solo la ventana de la app puede pedir el micrófono (para dictar); nada más
  session.defaultSession.setPermissionRequestHandler((wc, permiso, cb, detalles) => {
    cb(permiso === "media" && wc === win?.webContents && (detalles?.mediaTypes || []).every((m) => m === "audio"));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permiso) => permiso === "media" && wc === win?.webContents);
  crearVentana();
  iniciarOperador();
  // 🌐 Puente con la extensión de Chrome
  const puente = acciones.iniciarPuente({ token: tokenApp, uid: uidDeToken });
  puente.on("estado", (conectado) => win?.webContents.send("navegador:estado", conectado));
});
app.on("window-all-closed", () => { acciones.cerrar(); operador?.parar(); app.quit(); });
