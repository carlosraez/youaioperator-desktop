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

function resolver(ruta) {
  let r = String(ruta || "").trim().replace(/^["']|["']$/g, "");
  if (!r) throw new Error("Falta la ruta.");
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

async function buscar(carpeta, texto) {
  const raiz = resolver(carpeta);
  const q = String(texto || "").toLowerCase().trim();
  if (!q) throw new Error("Falta el texto a buscar.");
  const res = [];
  const recorrer = async (dir, prof) => {
    if (prof > 4 || res.length >= 200) return;
    let items = [];
    try { items = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const i of items) {
      if (i.name.startsWith(".")) continue;
      const p = path.join(dir, i.name);
      if (i.name.toLowerCase().includes(q)) res.push(`${i.isDirectory() ? "📁" : "📄"} ${p}`);
      if (i.isDirectory()) await recorrer(p, prof + 1);
      if (res.length >= 200) return;
    }
  };
  await recorrer(raiz, 0);
  return res.length ? `Encontrados ${res.length}${res.length >= 200 ? "+" : ""} en ${raiz}:\n${res.join("\n")}` : `No hay nada que contenga «${texto}» en ${raiz}.`;
}

async function moverOCopiar(lista, destino, copiar) {
  const dest = resolver(destino);
  await fs.mkdir(dest, { recursive: true });
  const hechos = [], fallos = [];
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
      hechos.push(`${path.basename(src)} → ${final}`);
    } catch (e) {
      fallos.push(`${original}: ${String(e?.message || e).slice(0, 150)}`);
    }
  }
  let s = `${copiar ? "Copiados" : "Movidos"} ${hechos.length} de ${lista.length} a ${dest}.`;
  if (hechos.length) s += `\n${hechos.slice(0, 60).join("\n")}${hechos.length > 60 ? "\n[…]" : ""}`;
  if (fallos.length) s += `\nNo se pudieron ${copiar ? "copiar" : "mover"}:\n${fallos.join("\n")}`;
  return s + "\nComprueba el resultado con listar_carpeta.";
}

const NOMBRES = new Set(["listar_carpeta", "buscar_archivos", "mover_archivos", "copiar_archivos", "crear_carpeta", "renombrar_archivo"]);

async function ejecutarArchivo(nombre, a = {}, opciones = {}) {
  try {
    switch (nombre) {
      case "listar_carpeta":
        return { pasos: [`Mirando la carpeta ${a.ruta}`], salida: await listar(a.ruta) };
      case "buscar_archivos":
        return { pasos: [`Buscando «${a.texto}» en ${a.carpeta}`], salida: await buscar(a.carpeta, a.texto) };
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

module.exports = { NOMBRES_ARCHIVOS: NOMBRES, ejecutarArchivo, resolver };
