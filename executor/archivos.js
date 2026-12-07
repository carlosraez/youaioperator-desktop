// ═══════════════════════════════════════════════════════════════════════════
// DropRAG Desktop — ARCHIVOS Y CARPETAS (directo, sin clics en Finder/Explorador)
// Ver, buscar, mover, copiar, renombrar y crear carpetas. Nunca borra.
// Mismo contrato que el resto: devuelve { pasos, salida, confirmar? }
// ═══════════════════════════════════════════════════════════════════════════
const fs = require("fs/promises");
const path = require("path");
const os = require("os");

let getPath = (n) => path.join(os.homedir(), { desktop: "Desktop", downloads: "Downloads", documents: "Documents", pictures: "Pictures" }[n] || "");
try { const { app } = require("electron"); if (app?.getPath) getPath = (n) => app.getPath(n); } catch {}

const ALIAS = {
  escritorio: "desktop", desktop: "desktop", descargas: "downloads", downloads: "downloads",
  documentos: "documents", documents: "documents", "mis documentos": "documents", imagenes: "pictures", "imágenes": "pictures", pictures: "pictures",
};

// Carpetas del sistema y de credenciales: el agente no las toca
const PROHIBIDA = [
  /^\/(System|Library|usr|bin|sbin|etc|private|var|opt|Applications|cores)(\/|$)/i,
  /^[a-z]:\\(windows|program files|program files \(x86\)|programdata)(\\|$)/i,
  /[\\/](\.ssh|\.aws|\.gnupg|\.config|Keychains|AppData)([\\/]|$)/i,
];

// 🌐 Unidades de red (W:, Z:…): cuando YouAI va «como administrador», Windows no le enseña las unidades
// conectadas por el usuario. Se traduce la letra a su ruta de red real (\\servidor\carpeta), que sí se ve.
let unidadesRed = null;
function unidadesDeRed() {
  if (unidadesRed) return unidadesRed;
  unidadesRed = {};
  if (process.platform !== "win32") return unidadesRed;
  try {
    const { execFileSync } = require("child_process");
    const out = execFileSync("reg", ["query", "HKCU\\Network", "/s", "/v", "RemotePath"], { encoding: "utf8", timeout: 5000, windowsHide: true });
    let letra = null;
    for (const l of out.split(/\r?\n/)) {
      const k = l.match(/\\Network\\([A-Za-z])\s*$/);
      if (k) { letra = k[1].toUpperCase(); continue; }
      const v = l.match(/RemotePath\s+REG_\w+\s+(.+)$/);
      if (v && letra) unidadesRed[letra] = v[1].trim();
    }
  } catch {}
  return unidadesRed;
}
function rutaDeRed(r) {
  const m = String(r || "").match(/^([A-Za-z]):[\\/]?(.*)$/);
  if (!m || process.platform !== "win32") return r;
  try { if (require("fs").existsSync(`${m[1]}:\\`)) return r; } catch {}
  const unc = unidadesDeRed()[m[1].toUpperCase()];
  return unc ? path.win32.join(unc, m[2] || "") : r;
}

function resolver(ruta) {
  let r = String(ruta || "").trim().replace(/^["']|["']$/g, "");
  if (!r) throw new Error("Falta la ruta.");
  r = rutaDeRed(r);
  const partes = r.split(/[\\/]/);
  const alias = ALIAS[partes[0].toLowerCase()];
  if (alias) r = path.join(getPath(alias), ...partes.slice(1));
  else if (r === "~" || r.startsWith("~/") || r.startsWith("~\\")) r = path.join(os.homedir(), r.slice(2));
  const abs = path.resolve(r);
  if (PROHIBIDA.some((re) => re.test(abs))) throw new Error(`BLOQUEADO POR SEGURIDAD: «${abs}» es una carpeta del sistema o de credenciales; el agente no la toca.`);
  return abs;
}

const enCasa = (abs) => abs.startsWith(os.homedir() + path.sep) || abs === os.homedir() || /^\\\\/.test(abs); // carpeta del usuario o de red
const tam = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const fecha = (d) => d.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric" });

async function libre(destino) {
  // No se sobrescribe nunca: «factura.pdf» → «factura (2).pdf»
  let intento = destino, n = 2;
  const ext = path.extname(destino), base = destino.slice(0, destino.length - ext.length);
  while (true) {
    try { await fs.access(intento); intento = `${base} (${n++})${ext}`; } catch { return intento; }
  }
}

async function listar(ruta) {
  const abs = resolver(ruta);
  const items = await fs.readdir(abs, { withFileTypes: true });
  const visibles = items.filter((i) => !i.name.startsWith(".") && i.name !== "desktop.ini" && i.name !== "Thumbs.db");
  const carpetas = visibles.filter((i) => i.isDirectory()).map((i) => i.name).sort((a, b) => a.localeCompare(b, "es"));
  const archivos = visibles.filter((i) => i.isFile()).map((i) => i.name).sort((a, b) => a.localeCompare(b, "es"));
  const lineas = [`Carpeta: ${abs}`, `${carpetas.length} carpetas y ${archivos.length} archivos`];
  for (const c of carpetas.slice(0, 150)) lineas.push(`📁 ${c}/`);
  for (const a of archivos.slice(0, 300)) {
    try { const s = await fs.stat(path.join(abs, a)); lineas.push(`📄 ${a} (${tam(s.size)}, ${fecha(s.mtime)})`); } catch { lineas.push(`📄 ${a}`); }
  }
  if (carpetas.length > 150 || archivos.length > 300) lineas.push("[…hay más: usa buscar_archivos para filtrar]");
  return lineas.join("\n");
}

const normalizar = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const escaparRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Por defecto busca la PALABRA al principio de un trozo del nombre: "asp" encuentra "Presupuesto_ASP96.pdf"
// pero no "areasprod.ts". Con parcial=true busca el texto en cualquier sitio.
async function buscar(carpeta, texto, parcial) {
  const c = normalizar(String(carpeta || "").trim());
  const raices = ["habituales", "todas", "todo", ""].includes(c)
    ? [getPath("desktop"), getPath("downloads"), getPath("documents")]
    : [resolver(carpeta)];
  const q = normalizar(String(texto || "").trim());
  if (!q) throw new Error("Falta el texto a buscar.");
  const re = parcial ? new RegExp(escaparRe(q)) : new RegExp(`(^|[^a-z0-9])${escaparRe(q)}`);
  const res = [];
  const vistos = new Set();
  const recorrer = async (dir, prof) => {
    if (prof > 4 || res.length >= 200) return;
    let items = [];
    try { items = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const i of items) {
      if (i.name.startsWith(".") || i.name === "node_modules") continue;
      const p = path.join(dir, i.name);
      if (vistos.has(p)) continue;
      vistos.add(p);
      if (re.test(normalizar(i.name))) res.push(`${i.isDirectory() ? "📁" : "📄"} ${p}`);
      else if (i.isDirectory()) await recorrer(p, prof + 1); // si la carpeta ya coincide, no se repite su contenido
      if (res.length >= 200) return;
    }
  };
  for (const r of raices) await recorrer(r, 0);
  const donde = raices.join(", ");
  return res.length
    ? `Encontrados ${res.length}${res.length >= 200 ? "+" : ""} en ${donde}:\n${res.join("\n")}\nRevisa cada nombre: descarta los que no tengan relación real con lo que pide el usuario.`
    : `No hay nada llamado «${texto}» en ${donde}.${parcial ? "" : " Prueba con parcial=true si el texto puede ir en mitad de una palabra."}`;
}

// Registro de movimientos para poder deshacer (en memoria, últimas 10 operaciones)
const movimientos = [];

async function moverOCopiar(lista, destino, copiar) {
  const dest = resolver(destino);
  await fs.mkdir(dest, { recursive: true });
  const hechos = [], fallos = [], registro = [];
  for (const original of lista) {
    try {
      const src = resolver(original);
      const final = await libre(path.join(dest, path.basename(src)));
      if (copiar) await fs.cp(src, final, { recursive: true, errorOnExist: true });
      else {
        try { await fs.rename(src, final); }
        catch (e) {
          if (e.code !== "EXDEV") throw e;
          // Otro disco o carpeta de red: se copia y, solo si la copia ha ido bien, se quita el original
          await fs.cp(src, final, { recursive: true, errorOnExist: true });
          await fs.rm(src, { recursive: true });
        }
      }
      hechos.push(`${src} → ${final}`);
      registro.push({ de: src, a: final });
    } catch (e) {
      fallos.push(`${original}: ${String(e?.message || e).slice(0, 150)}`);
    }
  }
  if (!copiar && registro.length) { movimientos.push(registro); if (movimientos.length > 10) movimientos.shift(); }
  let s = `${copiar ? "Copiados" : "Movidos"} ${hechos.length} de ${lista.length} a ${dest}.`;
  if (hechos.length) s += `\n${hechos.slice(0, 60).join("\n")}${hechos.length > 60 ? "\n[…]" : ""}`;
  if (fallos.length) s += `\nNo se pudieron ${copiar ? "copiar" : "mover"}:\n${fallos.join("\n")}`;
  return s + "\nComprueba el resultado con listar_carpeta.";
}

// Devuelve a su sitio original los archivos del último mover_archivos (o solo los indicados)
async function deshacer(soloEstos) {
  const ultimo = movimientos[movimientos.length - 1];
  if (!ultimo) return "No hay ningún movimiento que deshacer en esta sesión.";
  const filtro = Array.isArray(soloEstos) && soloEstos.length ? soloEstos.map((x) => normalizar(path.basename(String(x)))) : null;
  const devueltos = [], fallos = [], quedan = [];
  for (const m of ultimo) {
    if (filtro && !filtro.includes(normalizar(path.basename(m.a))) && !filtro.includes(normalizar(path.basename(m.de)))) { quedan.push(m); continue; }
    try {
      await fs.mkdir(path.dirname(m.de), { recursive: true });
      const final = await libre(m.de);
      await fs.rename(m.a, final);
      devueltos.push(`${path.basename(m.a)} → ${final}`);
    } catch (e) { fallos.push(`${path.basename(m.a)}: ${String(e?.message || e).slice(0, 120)}`); quedan.push(m); }
  }
  if (quedan.length) movimientos[movimientos.length - 1] = quedan; else movimientos.pop();
  let s = devueltos.length ? `Devueltos ${devueltos.length} a su sitio:\n${devueltos.join("\n")}` : "No se ha devuelto ninguno (revisa los nombres).";
  if (fallos.length) s += `\nNo se pudieron devolver:\n${fallos.join("\n")}`;
  return s;
}

const NOMBRES = new Set(["listar_carpeta", "buscar_archivos", "mover_archivos", "copiar_archivos", "crear_carpeta", "renombrar_archivo", "deshacer_movimiento", "leer_archivo", "crear_excel"]);

// «1.234,56 €» → 1234.56 ; «21%» → 0.21 ; lo demás se queda como texto
function numero(v) {
  if (typeof v === "number") return v;
  const t = String(v ?? "").trim();
  if (/^-?[\d.]+,\d+\s*€?$|^-?\d+\s*€?$|^-?\d{1,3}(\.\d{3})+\s*€?$/.test(t)) return Number(t.replace(/[€\s.]/g, "").replace(",", "."));
  if (/^-?\d+\.\d+\s*€?$/.test(t)) return Number(t.replace(/[€\s]/g, ""));
  return t;
}

// Crea un Excel nuevo o añade filas a uno existente (sin abrir Excel: rápido y sin errores de clics)
async function crearExcel(a) {
  const ExcelJS = require("exceljs");
  let abs = resolver(a.ruta);
  if (!/\.xlsx$/i.test(abs)) abs += ".xlsx";
  const columnas = (Array.isArray(a.columnas) ? a.columnas : []).map((c) => String(c).slice(0, 80)).slice(0, 50);
  const filas = (Array.isArray(a.filas) ? a.filas : []).slice(0, 5000).map((f) => (Array.isArray(f) ? f : [f]).slice(0, 50).map(numero));
  if (!filas.length && !columnas.length) throw new Error("No hay datos que escribir.");
  const libro = new ExcelJS.Workbook();
  let existe = false;
  try { await fs.access(abs); existe = true; } catch {}
  if (a.modo === "añadir" && existe) {
    await libro.xlsx.readFile(abs);
    const hoja = (a.hoja && libro.getWorksheet(String(a.hoja))) || libro.worksheets[0] || libro.addWorksheet(String(a.hoja || "Datos").slice(0, 31));
    // Si la última fila es la de TOTAL, las filas nuevas van encima y las sumas se amplían
    const ultima = hoja.getRow(hoja.rowCount);
    const esTotal = String(ultima.getCell(1).value || "").toUpperCase() === "TOTAL";
    if (esTotal) {
      const formulas = [];
      ultima.eachCell((c, i) => { if (c.value?.formula) formulas.push(i); });
      const n = hoja.rowCount;
      hoja.spliceRows(n, 1);
      filas.forEach((f) => hoja.addRow(f));
      const fila = hoja.addRow(["TOTAL"]);
      fila.font = { bold: true };
      const fin = hoja.rowCount - 1;
      for (const i of formulas) {
        const letra = hoja.getColumn(i).letter;
        fila.getCell(i).value = { formula: `SUM(${letra}2:${letra}${fin})` };
        fila.getCell(i).numFmt = "#,##0.00";
      }
    } else filas.forEach((f) => hoja.addRow(f));
    await libro.xlsx.writeFile(abs);
    return `Añadidas ${filas.length} filas a ${abs} (ahora tiene ${hoja.rowCount} filas contando la cabecera).`;
  }
  if (existe) abs = await libre(abs); // nunca se pisa un Excel que ya existe
  await fs.mkdir(path.dirname(abs), { recursive: true });
  const hoja = libro.addWorksheet(String(a.hoja || "Datos").slice(0, 31));
  if (columnas.length) {
    const cab = hoja.addRow(columnas);
    cab.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cab.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2B4C7E" } }; });
    hoja.views = [{ state: "frozen", ySplit: 1 }];
  }
  filas.forEach((f) => hoja.addRow(f));
  // Fila de totales con fórmulas para las columnas numéricas que se pidan
  const totales = (Array.isArray(a.totales) ? a.totales : []).map(String);
  if (totales.length && filas.length) {
    const ini = columnas.length ? 2 : 1, fin = hoja.rowCount;
    const fila = hoja.addRow(columnas.map((c, i) => (i === 0 ? "TOTAL" : null)));
    fila.font = { bold: true };
    columnas.forEach((c, i) => {
      if (!totales.includes(c)) return;
      const letra = hoja.getColumn(i + 1).letter;
      fila.getCell(i + 1).value = { formula: `SUM(${letra}${ini}:${letra}${fin})` };
    });
  }
  hoja.columns.forEach((col) => {
    let ancho = 10;
    col.eachCell({ includeEmpty: false }, (c) => { ancho = Math.max(ancho, String(c.value?.formula ? "000000000" : c.value ?? "").length + 2); });
    col.width = Math.min(ancho, 50);
    col.eachCell({ includeEmpty: false }, (c, n) => { if (n > 1 && (typeof c.value === "number" || c.value?.formula)) c.numFmt = "#,##0.00"; });
  });
  await libro.xlsx.writeFile(abs);
  return `Excel creado: ${abs} (${filas.length} filas). Ábrelo con abrir_programa para enseñárselo al usuario.`;
}

async function ejecutarArchivo(nombre, a = {}, opciones = {}) {
  try {
    switch (nombre) {
      case "listar_carpeta":
        return { pasos: [`Mirando la carpeta ${a.ruta}`], salida: await listar(a.ruta) };
      case "buscar_archivos":
        return { pasos: [`Buscando «${a.texto}» en ${a.carpeta || "Escritorio, Descargas y Documentos"}`], salida: await buscar(a.carpeta, a.texto, !!a.parcial) };
      case "leer_archivo":
        return { pasos: [`Leyendo ${path.basename(String(a.ruta || ""))}`], salida: await require("./leer").leerArchivo(a.ruta, resolver, a.desde) };
      case "deshacer_movimiento":
        return { pasos: ["Devolviendo archivos a su sitio"], salida: await deshacer(a.archivos) };
      case "crear_excel":
        return { pasos: [`${a.modo === "añadir" ? "Añadiendo filas a" : "Creando"} ${path.basename(String(a.ruta || "Excel"))}`], salida: await crearExcel(a) };
      case "crear_carpeta": {
        const abs = resolver(a.ruta);
        await fs.mkdir(abs, { recursive: true });
        return { pasos: [`Creando la carpeta ${path.basename(abs)}`], salida: `Carpeta lista: ${abs}` };
      }
      case "renombrar_archivo": {
        const src = resolver(a.ruta);
        const nuevo = String(a.nuevo_nombre || "").trim();
        if (!nuevo || /[\\/]/.test(nuevo)) throw new Error("El nuevo nombre no puede estar vacío ni llevar barras.");
        const final = await libre(path.join(path.dirname(src), nuevo));
        await fs.rename(src, final);
        return { pasos: [`Renombrando ${path.basename(src)}`], salida: `Renombrado: ${src} → ${final}` };
      }
      case "mover_archivos":
      case "copiar_archivos": {
        const lista = (Array.isArray(a.archivos) ? a.archivos : [a.archivos]).filter(Boolean).map(String);
        if (!lista.length) throw new Error("No hay archivos en la lista.");
        const copiar = nombre === "copiar_archivos";
        const dest = resolver(a.destino);
        // Pide permiso si son muchos o si salen de las carpetas del usuario
        if (!opciones.confirmado && (lista.length > 20 || !enCasa(dest))) {
          return { pasos: [], confirmar: `${copiar ? "copiar" : "mover"} ${lista.length} ${lista.length === 1 ? "elemento" : "elementos"} a «${dest}»` };
        }
        return { pasos: [`${copiar ? "Copiando" : "Moviendo"} ${lista.length} ${lista.length === 1 ? "archivo" : "archivos"} a ${path.basename(dest)}`], salida: await moverOCopiar(lista, a.destino, copiar) };
      }
    }
  } catch (e) {
    const msg = String(e?.message || e);
    if (/^BLOQUEADO/.test(msg)) return { pasos: [`⛔ ${msg}`], salida: msg };
    const amable = e?.code === "ENOENT" ? `No existe: ${e.path || ""}. Revisa la ruta con listar_carpeta.` : e?.code === "EACCES" || e?.code === "EPERM" ? `Sin permiso para acceder a ${e.path || "esa ruta"}.` : msg;
    return { pasos: [`⚠️ ${amable.slice(0, 120)}`], salida: `Error: ${amable}` };
  }
  return null;
}

module.exports = {
  rutaDeRed, NOMBRES_ARCHIVOS: NOMBRES, ejecutarArchivo, resolver };
