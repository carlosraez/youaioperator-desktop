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

async function reconocer({ idsExtension = [], chromeConectado = false } = {}) {
  const inicio = Date.now();
  const nombres = await programasInstalados();
  const programas = clasificar(nombres);
  const carpetas = mirarCarpetas();
  const tieneChrome = programas.some((p) => p.nombre === "Chrome" || p.nombre === "Edge");
  return {
    plataforma: process.platform,
    equipo: os.hostname(),
    totalProgramas: nombres.length,
    programas,
    carpetas,
    chrome: { instalado: tieneChrome, extension: chromeConectado || extensionInstalada(idsExtension), conectado: chromeConectado },
    ms: Date.now() - inicio,
  };
}

module.exports = { reconocer };
