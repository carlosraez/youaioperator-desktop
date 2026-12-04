// 🔎 Reconocimiento del ordenador (primer arranque del operador)
// Como una persona nueva el primer día: mira qué programas hay, dónde están los papeles y si tiene acceso a internet.
// Solo lee NOMBRES (programas instalados, nombres y extensiones de archivos): no abre ni sube ningún documento.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

// Programas que conocemos → para qué sirven en una oficina
const CATALOGO = [
  // Contabilidad y gestión (España)
  { re: /\ba3\s?(asesor|erp|eco|con|nom|innuva|factura)|wolters kluwer a3/i, nombre: "a3 (Wolters Kluwer)", tipo: "contabilidad" },
  { re: /contaplus|sage\s?50|sage despachos|sage 200|\bsage\b/i, nombre: "Sage / ContaPlus", tipo: "contabilidad" },
  { re: /contasol/i, nombre: "ContaSol", tipo: "contabilidad" },
  { re: /factusol/i, nombre: "FactuSol", tipo: "facturacion" },
  { re: /nominasol/i, nombre: "NominaSol", tipo: "nominas" },
  { re: /tpvsol/i, nombre: "TPVSol", tipo: "facturacion" },
  { re: /holded/i, nombre: "Holded", tipo: "contabilidad" },
  { re: /contasimple/i, nombre: "Contasimple", tipo: "contabilidad" },
  { re: /\bodoo\b/i, nombre: "Odoo", tipo: "erp" },
  { re: /\bsap\b|sap gui|sap business/i, nombre: "SAP", tipo: "erp" },
  { re: /navision|dynamics (nav|365|gp)|business central/i, nombre: "Microsoft Dynamics", tipo: "erp" },
  { re: /ekon|distrito k|ahora erp|clipper erp|delsol|software del sol/i, nombre: null, tipo: "erp" },
  { re: /oracle (e-business|jd edwards|netsuite)|\bnetsuite\b|jd edwards/i, nombre: "Oracle", tipo: "erp" },
  { re: /salesforce/i, nombre: "Salesforce", tipo: "crm" },
  { re: /hubspot/i, nombre: "HubSpot", tipo: "crm" },
  { re: /\bzoho\b/i, nombre: "Zoho", tipo: "crm" },
  { re: /pipedrive/i, nombre: "Pipedrive", tipo: "crm" },
  { re: /zendesk/i, nombre: "Zendesk", tipo: "soporte" },
  { re: /\bjira\b/i, nombre: "Jira", tipo: "soporte" },
  { re: /quickbooks/i, nombre: "QuickBooks", tipo: "contabilidad" },
  { re: /xero/i, nombre: "Xero", tipo: "contabilidad" },
  // Ofimática
  { re: /^microsoft excel|^excel$|microsoft 365|microsoft office/i, nombre: "Excel", tipo: "hoja" },
  { re: /^microsoft word|^word$/i, nombre: "Word", tipo: "texto" },
  { re: /^microsoft outlook|^outlook$/i, nombre: "Outlook", tipo: "correo" },
  { re: /^microsoft powerpoint|^powerpoint$/i, nombre: "PowerPoint", tipo: "presentacion" },
  { re: /libreoffice/i, nombre: "LibreOffice", tipo: "hoja" },
  { re: /^numbers$/i, nombre: "Numbers", tipo: "hoja" },
  { re: /^pages$/i, nombre: "Pages", tipo: "texto" },
  { re: /thunderbird/i, nombre: "Thunderbird", tipo: "correo" },
  { re: /^mail$/i, nombre: "Mail", tipo: "correo" },
  { re: /^spark|^airmail/i, nombre: null, tipo: "correo" },
  // PDF y firma
  { re: /acrobat|adobe reader/i, nombre: "Adobe Acrobat", tipo: "pdf" },
  { re: /autofirma/i, nombre: "AutoFirma", tipo: "firma" },
  { re: /configurador fnmt|fnmt/i, nombre: "Certificado FNMT", tipo: "firma" },
  // Navegadores
  { re: /^google chrome$|^chrome$/i, nombre: "Chrome", tipo: "navegador" },
  { re: /microsoft edge/i, nombre: "Edge", tipo: "navegador" },
  { re: /firefox/i, nombre: "Firefox", tipo: "navegador" },
  { re: /^safari$/i, nombre: "Safari", tipo: "navegador" },
  // Comunicación y nube
  { re: /^whatsapp/i, nombre: "WhatsApp", tipo: "mensajes" },
  { re: /microsoft teams|^teams/i, nombre: "Teams", tipo: "mensajes" },
  { re: /^slack/i, nombre: "Slack", tipo: "mensajes" },
  { re: /dropbox/i, nombre: "Dropbox", tipo: "nube" },
  { re: /google drive/i, nombre: "Google Drive", tipo: "nube" },
  { re: /onedrive/i, nombre: "OneDrive", tipo: "nube" },
];

function ejecutar(cmd, args, ms = 20000) {
  return new Promise((ok) => {
    execFile(cmd, args, { timeout: ms, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, out) => ok(err ? "" : String(out || "")));
  });
}

function leerDir(dir) { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } }

async function programasInstalados() {
  const nombres = new Set();
  if (process.platform === "darwin") {
    for (const d of ["/Applications", "/Applications/Utilities", "/System/Applications", path.join(os.homedir(), "Applications")]) {
      for (const e of leerDir(d)) {
        if (e.name.endsWith(".app")) nombres.add(e.name.replace(/\.app$/, ""));
        else if (e.isDirectory()) for (const s of leerDir(path.join(d, e.name))) if (s.name.endsWith(".app")) nombres.add(s.name.replace(/\.app$/, ""));
      }
    }
  } else if (process.platform === "win32") {
    const ps = "$k='HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*';" +
      "Get-ItemProperty $k -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and -not $_.SystemComponent } | ForEach-Object { $_.DisplayName }";
    const out = await ejecutar("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps]);
    out.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).forEach((x) => nombres.add(x));
    // Accesos del menú Inicio (programas portátiles o antiguos que no salen en el registro)
    const menus = [path.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft\\Windows\\Start Menu\\Programs"), path.join(process.env.APPDATA || "", "Microsoft\\Windows\\Start Menu\\Programs")];
    for (const m of menus) for (const e of leerDir(m)) {
      if (e.name.endsWith(".lnk")) nombres.add(e.name.replace(/\.lnk$/, ""));
      else if (e.isDirectory()) for (const s of leerDir(path.join(m, e.name))) if (s.name.endsWith(".lnk")) nombres.add(s.name.replace(/\.lnk$/, ""));
    }
    // Las apps de Office modernas no siempre salen con su nombre
    if ([...nombres].some((n) => /microsoft 365|office/i.test(n))) ["Excel", "Word", "Outlook"].forEach((n) => nombres.add(n));
  }
  return [...nombres];
}

function clasificar(nombres) {
  const vistos = new Map();
  for (const n of nombres) {
    if (/uninstall|desinstal|update|helper|runtime|redistributable|driver|sdk|\bkb\d/i.test(n)) continue;
    for (const c of CATALOGO) {
      if (c.re.test(n)) {
        const nombre = c.nombre || n.replace(/\s*\(.*?\)\s*/g, "").slice(0, 40);
        if (!vistos.has(nombre)) vistos.set(nombre, { nombre, tipo: c.tipo });
        break;
      }
    }
  }
  return [...vistos.values()];
}

// ¿Está instalada la extensión del operador en algún perfil de Chrome o Edge?
function extensionInstalada(ids) {
  const bases = process.platform === "darwin"
    ? [path.join(os.homedir(), "Library/Application Support/Google/Chrome"), path.join(os.homedir(), "Library/Application Support/Microsoft Edge")]
    : [path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\User Data"), path.join(process.env.LOCALAPPDATA || "", "Microsoft\\Edge\\User Data")];
  for (const b of bases) for (const perfil of leerDir(b)) {
    if (!perfil.isDirectory() || !/^(Default|Profile \d+)$/.test(perfil.name)) continue;
    for (const id of ids) if (fs.existsSync(path.join(b, perfil.name, "Extensions", id))) return true;
    // Cargada a mano (modo desarrollador): aparece en Preferences
    try {
      const pref = fs.readFileSync(path.join(b, perfil.name, "Secure Preferences"), "utf8");
      if (ids.some((id) => pref.includes(`"${id}"`))) return true;
    } catch {}
  }
  return false;
}

// Documentos recientes (para entender a qué te dedicas). Se excluyen los personales o sensibles por el nombre.
const PERSONAL = /dni|nie|pasaporte|passport|m[eé]dic|salud|analític|receta|n[oó]mina|vida laboral|hipoteca|extracto|contraseñ|password|certificado digital|\.p12|\.pfx/i;
function documentosRecientes(max = 15) {
  const casa = os.homedir();
  const dirs = ["Desktop", "Escritorio", "Documents", "Documentos", "Downloads", "Descargas"].map((d) => path.join(casa, d)).filter((d) => fs.existsSync(d));
  const lista = [];
  const recorrer = (dir, nivel) => {
    for (const e of leerDir(dir)) {
      if (e.name.startsWith(".")) continue;
      const ruta = path.join(dir, e.name);
      if (e.isDirectory()) { if (nivel < 2 && !/^(node_modules|Library|AppData|\.git)$/.test(e.name)) recorrer(ruta, nivel + 1); continue; }
      if (!/\.(pdf|docx|xlsx|csv|txt|md)$/i.test(e.name) || PERSONAL.test(e.name)) continue;
      try { const st = fs.statSync(ruta); if (st.size < 30 * 1048576) lista.push({ ruta, nombre: e.name, mtime: st.mtimeMs }); } catch {}
      if (lista.length > 3000) return;
    }
  };
  dirs.forEach((d) => recorrer(d, 0));
  return lista.sort((a, b) => b.mtime - a.mtime).slice(0, max);
}

// Carpetas de trabajo: cuántos documentos de cada tipo hay (solo nombres, hasta 2 niveles)
function mirarCarpetas() {
  const casa = os.homedir();
  const candidatas = [
    ["Escritorio", ["Desktop", "Escritorio"]],
    ["Documentos", ["Documents", "Documentos"]],
    ["Descargas", ["Downloads", "Descargas"]],
  ];
  const res = [];
  for (const [nombre, alias] of candidatas) {
    const ruta = alias.map((a) => path.join(casa, a)).find((r) => fs.existsSync(r));
    if (!ruta) continue;
    const c = { nombre, ruta, pdf: 0, excel: 0, word: 0, total: 0, facturas: 0, subcarpetas: [] };
    let vistos = 0;
    const recorrer = (dir, nivel) => {
      for (const e of leerDir(dir)) {
        if (vistos++ > 4000) return;
        if (e.name.startsWith(".")) continue;
        if (e.isDirectory()) {
          if (nivel === 0 && c.subcarpetas.length < 8 && !/^(node_modules|Library|AppData)$/.test(e.name)) c.subcarpetas.push(e.name);
          if (nivel < 1) recorrer(path.join(dir, e.name), nivel + 1);
          continue;
        }
        c.total++;
        const x = path.extname(e.name).toLowerCase();
        if (x === ".pdf") c.pdf++;
        else if ([".xlsx", ".xls", ".csv", ".ods", ".numbers"].includes(x)) c.excel++;
        else if ([".docx", ".doc", ".odt", ".pages"].includes(x)) c.word++;
        if (/factura|invoice|fra[\s_-]?\d|albar[aá]n/i.test(e.name)) c.facturas++;
      }
    };
    recorrer(ruta, 0);
    res.push(c);
  }
  return res;
}

// ── Lo que USAS de verdad (no solo lo instalado) ─────────────────────────────
// Mac: apps abiertas ahora + apps usadas en los últimos 30 días (Spotlight).
// Windows: ventanas abiertas ahora + programas ejecutados (UserAssist) con su última fecha.
async function usoProgramas() {
  const uso = new Map(); // nombre del programa → { ahora: bool, ultimo: ms }
  const marcar = (n, datos) => { if (!n) return; const k = n.trim(); uso.set(k, { ...(uso.get(k) || {}), ...datos }); };
  if (process.platform === "darwin") {
    const ps = await ejecutar("ps", ["-axo", "comm"]);
    for (const l of ps.split("\n")) { const m = l.match(/\/([^/]+)\.app\/Contents\/MacOS\//); if (m) marcar(m[1], { ahora: true, ultimo: Date.now() }); }
    const recientes = await ejecutar("mdfind", ["-onlyin", "/Applications", "-onlyin", "/System/Applications", "kMDItemContentType == 'com.apple.application-bundle' && kMDItemLastUsedDate >= $time.today(-30)"]);
    for (const ruta of recientes.split("\n").filter(Boolean)) {
      const n = path.basename(ruta).replace(/\.app$/, "");
      const f = await ejecutar("mdls", ["-name", "kMDItemLastUsedDate", "-raw", ruta], 3000);
      const ms = Date.parse(f.replace(" +0000", "Z").replace(" ", "T"));
      marcar(n, { ultimo: Math.max(uso.get(n)?.ultimo || 0, isNaN(ms) ? Date.now() - 86400000 : ms) });
    }
  } else if (process.platform === "win32") {
    const ps = [
      "$ErrorActionPreference='SilentlyContinue';",
      "Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { 'AHORA|' + $_.ProcessName + '|' + $_.Description }",
      "$k='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\UserAssist\\{CEBFF5CD-ACE2-4F4F-9178-9926F41749EA}\\Count';",
      "$v=Get-Item $k; foreach($n in $v.GetValueNames()){ $d=$v.GetValue($n); if($d -is [byte[]] -and $d.Length -ge 68){",
      " $r=-join ($n.ToCharArray() | ForEach-Object { $c=[int]$_; if($c -ge 65 -and $c -le 90){[char](65+($c-65+13)%26)} elseif($c -ge 97 -and $c -le 122){[char](97+($c-97+13)%26)} else {$_} });",
      " $veces=[BitConverter]::ToInt32($d,4); $ft=[BitConverter]::ToInt64($d,60); if($ft -gt 0 -and $veces -gt 0){ 'USADO|' + $r + '|' + [DateTime]::FromFileTimeUtc($ft).ToString('o') + '|' + $veces } } }",
    ].join(" ");
    const out = await ejecutar("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps]);
    for (const l of out.split(/\r?\n/)) {
      const [tipo, a, b, c] = l.split("|");
      if (tipo === "AHORA") { marcar(b || a, { ahora: true, ultimo: Date.now() }); if (b && a) marcar(a, { ahora: true, ultimo: Date.now() }); }
      if (tipo === "USADO" && a) {
        const n = path.basename(a).replace(/\.(exe|lnk)$/i, "");
        const ms = Date.parse(b);
        if (!isNaN(ms) && Date.now() - ms < 60 * 86400000) marcar(n, { ultimo: Math.max(uso.get(n)?.ultimo || 0, ms), veces: Number(c) || 1 });
      }
    }
  }
  return uso;
}

// Webs de TRABAJO que más usas (Chrome/Edge). Solo se cuentan las de esta lista; el resto del historial ni se mira.
const WEBS = [
  [/(^|\.)mail\.google\.com$/, "Gmail", "correo"],
  [/outlook\.(office|office365|live)\.com$/, "Outlook (web)", "correo"],
  [/(^|\.)holded\.com$/, "Holded", "contabilidad"],
  [/a3innuva|wolterskluwer/, "a3innuva", "contabilidad"],
  [/(^|\.)quipuapp\.com$|getquipu/, "Quipu", "contabilidad"],
  [/(^|\.)contasimple\.com$/, "Contasimple", "contabilidad"],
  [/(^|\.)(salesforce|force|lightning\.force)\.com$/, "Salesforce", "crm"],
  [/(^|\.)hubspot\.com$/, "HubSpot", "crm"],
  [/(^|\.)zoho\.(com|eu)$/, "Zoho", "crm"],
  [/(^|\.)pipedrive\.com$/, "Pipedrive", "crm"],
  [/(^|\.)odoo\.com$/, "Odoo", "erp"],
  [/(^|\.)docs\.google\.com$/, "Google Docs y Sheets", "hoja"],
  [/(^|\.)drive\.google\.com$/, "Google Drive", "nube"],
  [/(^|\.)notion\.so$/, "Notion", "texto"],
  [/(^|\.)zendesk\.com$/, "Zendesk", "soporte"],
  [/(^|\.)atlassian\.net$/, "Jira", "soporte"],
  [/(^|\.)myshopify\.com$|admin\.shopify\.com/, "Shopify", "tienda"],
  [/sellercentral\.amazon/, "Amazon Seller Central", "tienda"],
  [/(^|\.)factorialhr\.(com|es)$/, "Factorial", "rrhh"],
  [/agenciatributaria\.(gob\.)?es$/, "Agencia Tributaria", "portal"],
  [/seg-social\.(gob\.)?es$|importass/, "Seguridad Social", "portal"],
  [/(^|\.)face\.gob\.es$/, "FACe", "portal"],
  [/(^|\.)web\.whatsapp\.com$/, "WhatsApp Web", "mensajes"],
  [/(^|\.)linkedin\.com$/, "LinkedIn", "redes"],
  [/(^|\.)business\.facebook\.com$|(^|\.)adsmanager\.facebook\.com$/, "Meta Business Suite", "redes"],
  [/(^|\.)instagram\.com$/, "Instagram", "redes"],
  [/(^|\.)facebook\.com$/, "Facebook", "redes"],
  [/(^|\.)(x|twitter)\.com$/, "X (Twitter)", "redes"],
  [/(^|\.)tiktok\.com$/, "TikTok", "redes"],
  [/(^|\.)studio\.youtube\.com$/, "YouTube Studio", "redes"],
  [/(^|\.)business\.google\.com$/, "Perfil de empresa de Google", "redes"],
  [/(^|\.)stripe\.com$/, "Stripe", "cobros"],
  [/(^|\.)github\.com$/, "GitHub", "desarrollo"],
  [/(^|\.)vercel\.com$/, "Vercel", "desarrollo"],
  [/console\.firebase\.google\.com$/, "Firebase", "desarrollo"],
  [/(^|\.)figma\.com$/, "Figma", "diseno"],
  [/(^|\.)canva\.com$/, "Canva", "diseno"],
  [/bbva\.es$|bancosantander\.es$|santander\.es$|caixabank\.es$|bankinter\.com$|bancsabadell\.com$|ing\.es$|kutxabank\.es$|unicajabanco\.es$|ibercaja\.es$|abanca\.com$|cajamar\.es$|bancamarch\.es$|openbank\.es$|ruralvia\.com$/, "Tu banca online", "banca"],
];

// Todos los navegadores habituales: Chrome, Edge, Brave, Arc, Vivaldi, Opera (mismo formato), Firefox y Safari
function perfilesNavegador() {
  const casa = os.homedir();
  const mac = process.platform === "darwin";
  const app = mac ? path.join(casa, "Library/Application Support") : (process.env.LOCALAPPDATA || "");
  const roam = mac ? app : (process.env.APPDATA || "");
  const chromium = mac
    ? [["Chrome", "Google/Chrome"], ["Edge", "Microsoft Edge"], ["Brave", "BraveSoftware/Brave-Browser"], ["Arc", "Arc/User Data"], ["Vivaldi", "Vivaldi"], ["Opera", "com.operasoftware.Opera"]]
    : [["Chrome", "Google\\Chrome\\User Data"], ["Edge", "Microsoft\\Edge\\User Data"], ["Brave", "BraveSoftware\\Brave-Browser\\User Data"], ["Vivaldi", "Vivaldi\\User Data"], ["Opera", "..\\Roaming\\Opera Software\\Opera Stable"]];
  const res = [];
  for (const [nav, rel] of chromium) {
    const base = path.join(app, rel);
    if (fs.existsSync(path.join(base, "History"))) res.push({ nav, tipo: "chromium", dir: base }); // Opera: perfil único
    for (const p of leerDir(base)) if (p.isDirectory() && /^(Default|Profile \d+)$/.test(p.name)) res.push({ nav, tipo: "chromium", dir: path.join(base, p.name) });
  }
  const ff = mac ? path.join(app, "Firefox/Profiles") : path.join(roam, "Mozilla\\Firefox\\Profiles");
  for (const p of leerDir(ff)) if (p.isDirectory() && fs.existsSync(path.join(ff, p.name, "places.sqlite"))) res.push({ nav: "Firefox", tipo: "firefox", dir: path.join(ff, p.name) });
  if (mac && fs.existsSync(path.join(casa, "Library/Safari"))) res.push({ nav: "Safari", tipo: "safari", dir: path.join(casa, "Library/Safari") });
  return res;
}

// Lee el historial de los últimos 30 días de cada navegador. Solo se quedan las webs de la lista WEBS.
function websDeTrabajo() {
  const cuenta = new Map(); // nombre → { nombre, tipo, visitas, navegadores }
  const navegadores = new Map(); // navegador → { leido: bool, motivo? }
  const sumar = (host, n, nav) => {
    for (const [re, nombre, tipo] of WEBS) if (re.test(host)) {
      const c = cuenta.get(nombre) || { nombre, tipo, visitas: 0, navegadores: [] };
      c.visitas += n; if (!c.navegadores.includes(nav)) c.navegadores.push(nav);
      cuenta.set(nombre, c); return;
    }
  };
  let sqlite = null;
  try { sqlite = require("node:sqlite"); } catch {}
  const hace30 = Date.now() - 30 * 86400000;
  const CONSULTA = {
    chromium: { fichero: "History", sql: "SELECT url, visit_count AS n FROM urls WHERE last_visit_time > ? ORDER BY visit_count DESC LIMIT 5000", desde: (hace30 + 11644473600000) * 1000 },
    firefox: { fichero: "places.sqlite", sql: "SELECT url, visit_count AS n FROM moz_places WHERE last_visit_date > ? ORDER BY visit_count DESC LIMIT 5000", desde: hace30 * 1000 },
    safari: { fichero: "History.db", sql: "SELECT i.url AS url, COUNT(v.id) AS n FROM history_items i JOIN history_visits v ON v.history_item = i.id WHERE v.visit_time > ? GROUP BY i.id ORDER BY n DESC LIMIT 5000", desde: hace30 / 1000 - 978307200 },
  };
  for (const perf of perfilesNavegador()) {
    const q = CONSULTA[perf.tipo];
    const estado = navegadores.get(perf.nav) || { leido: false };
    if (sqlite?.DatabaseSync) {
      // Se copia porque el navegador tiene el archivo bloqueado mientras está abierto
      const copia = path.join(os.tmpdir(), `youai-hist-${process.pid}-${Math.random().toString(36).slice(2)}.db`);
      try {
        fs.copyFileSync(path.join(perf.dir, q.fichero), copia);
        for (const extra of ["-wal"]) { try { fs.copyFileSync(path.join(perf.dir, q.fichero + extra), copia + extra); } catch {} }
        const db = new sqlite.DatabaseSync(copia, { readOnly: true });
        for (const f of db.prepare(q.sql).all(q.desde)) { try { sumar(new URL(f.url).hostname, Number(f.n) || 1, perf.nav); } catch {} }
        db.close();
        estado.leido = true;
      } catch (e) {
        if (!estado.leido) estado.motivo = /EPERM|EACCES|operation not permitted/i.test(String(e?.message || e)) ? "permiso" : "no se pudo leer";
      } finally { for (const x of ["", "-wal", "-shm"]) { try { fs.unlinkSync(copia + x); } catch {} } }
    }
    // Sin historial legible: los marcadores (Chromium) como pista
    if (!estado.leido && perf.tipo === "chromium") {
      try {
        const bm = JSON.parse(fs.readFileSync(path.join(perf.dir, "Bookmarks"), "utf8"));
        const recorrer = (n) => { if (!n) return; if (n.url) { try { sumar(new URL(n.url).hostname, 3, perf.nav); } catch {} } (n.children || []).forEach(recorrer); };
        Object.values(bm.roots || {}).forEach(recorrer);
      } catch {}
    }
    navegadores.set(perf.nav, estado);
  }
  return {
    webs: [...cuenta.values()].filter((c) => c.visitas >= 2).sort((a, b) => b.visitas - a.visitas),
    navegadores: [...navegadores].map(([nombre, e]) => ({ nombre, ...e })),
  };
}

async function reconocer({ idsExtension = [], chromeConectado = false } = {}) {
  const inicio = Date.now();
  const [nombres, uso] = await Promise.all([programasInstalados(), usoProgramas()]);
  // Lo que está en uso también cuenta aunque no salga como instalado (programas portátiles, apps del sistema)
  const programas = clasificar([...new Set([...nombres, ...uso.keys()])]);
  // ¿Lo usas? Buscamos su nombre entre lo abierto ahora y lo usado en los últimos días
  const usoDe = (p) => {
    let mejor = null;
    for (const [n, u] of uso) {
      const c = CATALOGO.find((x) => x.re.test(n) && (x.nombre || n) === p.nombre) || (n.toLowerCase().includes(p.nombre.toLowerCase().split(" ")[0]) ? {} : null);
      if (c && (!mejor || (u.ultimo || 0) > (mejor.ultimo || 0) || u.ahora)) mejor = { ...(mejor || {}), ...u, ahora: !!(u.ahora || mejor?.ahora) };
    }
    return mejor;
  };
  for (const p of programas) {
    const u = usoDe(p);
    p.ahora = !!u?.ahora;
    p.ultimo = u?.ultimo || 0;
  }
  programas.sort((a, b) => (b.ahora - a.ahora) || (b.ultimo - a.ultimo));
  // Otros programas que usas y no están en el catálogo (p. ej. VS Code, Figma, Terminal): solo el nombre
  const conocidos = new Set(programas.map((p) => p.nombre.toLowerCase()));
  const RUIDO = /helper|agent|updater|daemon|service|launcher|crash|login|loginwindow|finder|systemsettings|system settings|preferencias|ajustes|dock|spotlight|notification|control ?center|textinputmenu|siri|universalcontrol|wallpaper|electron|youai|claude|^python|^node|^java$/i;
  const otros = [...uso.entries()]
    .filter(([n, u]) => (u.ahora || u.ultimo) && !RUIDO.test(n) && !conocidos.has(n.toLowerCase()) && !CATALOGO.some((c) => c.re.test(n)))
    .sort((a, b) => (b[1].ahora - a[1].ahora) || ((b[1].ultimo || 0) - (a[1].ultimo || 0)))
    .slice(0, 12)
    .map(([nombre, u]) => ({ nombre, tipo: "otro", ahora: !!u.ahora, ultimo: u.ultimo || 0 }));
  const { webs, navegadores } = websDeTrabajo();
  const carpetas = mirarCarpetas();
  const tieneChrome = programas.some((p) => p.nombre === "Chrome" || p.nombre === "Edge") || navegadores.some((n) => n.nombre === "Chrome" || n.nombre === "Edge");
  return {
    plataforma: process.platform,
    equipo: os.hostname(),
    totalProgramas: nombres.length,
    programas,
    otros,
    recientes: documentosRecientes(),
    webs,
    navegadores,
    carpetas,
    chrome: { instalado: tieneChrome, extension: chromeConectado || extensionInstalada(idsExtension), conectado: chromeConectado },
    ms: Date.now() - inicio,
  };
}

module.exports = { reconocer };
