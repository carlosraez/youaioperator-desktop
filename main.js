// ═══════════════════════════════════════════════════════════════════════════
// DropRAG Desktop — proceso principal (Electron)
// Ventana del chat a la derecha de la pantalla + ejecutor de acciones en Windows.
// El "cerebro" es el mismo de la extensión: la Cloud Function agenteNavegadorPaso
// con entorno: "escritorio".
// ═══════════════════════════════════════════════════════════════════════════
const { app, BrowserWindow, ipcMain, safeStorage, screen, shell, systemPreferences } = require("electron");
const path = require("path");
const fs = require("fs");
const http = require("http");
const crypto = require("crypto");
const acciones = require("./executor");
const CFG = require("./config");

let win = null;

if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function crearVentana() {
  const { workArea } = screen.getPrimaryDisplay();
  const ancho = 440;
  win = new BrowserWindow({
    width: ancho,
    height: workArea.height,
    x: workArea.x + workArea.width - ancho,
    y: workArea.y,
    minWidth: 360,
    title: "DropRAG Desktop",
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

// ── Entrar con el navegador (Google o cualquier método de droprag.ai) ───────
// La app escucha un momento en 127.0.0.1, abre droprag.ai/escritorio/conectar en el navegador,
// el usuario entra como siempre y la web devuelve un token de un solo uso que aquí se canjea.
const WEB = CFG.webBase || "https://droprag.ai";
let loginEnCurso = null;

function paginaRespuesta(titulo, texto, ok) {
  return `<!doctype html><meta charset="utf-8"><title>DropRAG Desktop</title>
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
        return res.end(paginaRespuesta("Enlace caducado", "Vuelve a DropRAG Desktop y pulsa «Continuar con Google» otra vez.", false));
      }
      try {
        const s = await canjearToken(u.searchParams.get("token") || "");
        guardarSesion(s);
        res.writeHead(200);
        res.end(paginaRespuesta("DropRAG Desktop conectado", `Has entrado como ${s.email || "tu cuenta"}. Ya puedes cerrar esta pestaña y volver a la app.`, true));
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
      shell.openExternal(`${WEB}/escritorio/conectar?puerto=${puerto}&estado=${estado}`);
    });
  });
});
ipcMain.handle("login:cancelar", () => { loginEnCurso?.cancelar(); return true; });
ipcMain.handle("sesion:borrar", () => {
  try { fs.unlinkSync(ficheroSesion()); } catch {}
  return true;
});

ipcMain.handle("config", () => ({
  endpoint: CFG.endpoint,
  firebaseApiKey: CFG.firebaseApiKey,
  maxPasos: CFG.maxPasos || 250,
  plataforma: process.platform,
  version: app.getVersion(),
}));

ipcMain.handle("accion", (_e, nombre, args, opciones) => acciones.ejecutarAccion(String(nombre), args || {}, opciones || {}));

ipcMain.handle("encima", (_e, valor) => { win?.setAlwaysOnTop(!!valor); return !!valor; });

// En Mac, controlar otros programas necesita el permiso de Accesibilidad: macOS lo pide aquí
ipcMain.handle("permisos", (_e, preguntar = true) => {
  if (process.platform !== "darwin") return { accesibilidad: true };
  return { accesibilidad: systemPreferences.isTrustedAccessibilityClient(!!preguntar), app: app.isPackaged ? "DropRAG Desktop" : "Electron" };
});
// Abre directamente Ajustes del Sistema › Privacidad y seguridad › Accesibilidad
ipcMain.handle("abrir:accesibilidad", () => {
  if (process.platform === "darwin") shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility");
  return true;
});

app.whenReady().then(() => {
  crearVentana();
  // 🌐 Puente con la extensión de Chrome
  const puente = acciones.iniciarPuente({ token: tokenApp, uid: uidDeToken });
  puente.on("estado", (conectado) => win?.webContents.send("navegador:estado", conectado));
});
app.on("window-all-closed", () => { acciones.cerrar(); app.quit(); });
