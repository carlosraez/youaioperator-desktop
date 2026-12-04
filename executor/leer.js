// ═══════════════════════════════════════════════════════════════════════════
// DropRAG Desktop — LEER EL CONTENIDO DE DOCUMENTOS sin abrirlos en pantalla
// PDF (texto), Word (.docx), Excel (.xlsx: todas las hojas), CSV y texto.
// Para que el agente decida por lo que DICE el documento, no por su nombre.
// ═══════════════════════════════════════════════════════════════════════════
const fs = require("fs/promises");
const path = require("path");

const MAX_CARACTERES = 20000;
const MAX_MB = 50;

// Documentos largos (manuales, cursos): se leen por trozos con «desde» (carácter de inicio)
function recortar(texto, desde = 0) {
  const t = String(texto || "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  const ini = Math.max(0, Math.min(Number(desde) || 0, t.length));
  const trozo = t.slice(ini, ini + MAX_CARACTERES);
  const fin = ini + trozo.length;
  if (ini === 0 && fin >= t.length) return trozo;
  return `[Caracteres ${ini}–${fin} de ${t.length}]\n${trozo}` + (fin < t.length ? `\n[…sigue: vuelve a llamar a leer_archivo con desde=${fin} para leer el siguiente trozo]` : "\n[fin del documento]");
}

async function leerPdf(abs) {
  const { getDocumentProxy, extractText } = await import("unpdf");
  const datos = new Uint8Array(await fs.readFile(abs));
  const pdf = await getDocumentProxy(datos);
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  const paginas = Array.isArray(text) ? text : [String(text)];
  const total = paginas.join("").replace(/\s/g, "").length;
  if (total < 25 * Math.max(1, totalPages)) {
    return `PDF de ${totalPages} página(s) SIN TEXTO: parece escaneado (es una imagen). Para leerlo, ábrelo con abrir_programa y míralo con ver_pantalla.`;
  }
  return `PDF de ${totalPages} página(s):\n` + paginas.map((p, i) => `── Página ${i + 1} ──\n${p.trim()}`).join("\n\n");
}

async function leerDocx(abs) {
  const mammoth = require("mammoth");
  const { value } = await mammoth.extractRawText({ path: abs });
  return `Documento de Word:\n${value}`;
}

function valorCelda(v) {
  if (v == null) return "";
  if (v instanceof Date) return v.toLocaleDateString("es-ES");
  if (typeof v === "object") {
    if ("result" in v) return valorCelda(v.result);       // fórmula: su resultado
    if ("text" in v) return String(v.text);                 // hipervínculo
    if (Array.isArray(v.richText)) return v.richText.map((r) => r.text).join("");
    return "";
  }
  return String(v);
}

async function leerXlsx(abs) {
  const ExcelJS = require("exceljs");
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.readFile(abs);
  const partes = [];
  libro.eachSheet((hoja) => {
    const filas = [];
    hoja.eachRow({ includeEmpty: false }, (fila, n) => {
      if (filas.length >= 400) return;
      const celdas = (fila.values || []).slice(1).map(valorCelda);
      while (celdas.length && celdas[celdas.length - 1] === "") celdas.pop();
      if (celdas.length) filas.push(`${n}: ${celdas.join(" | ")}`);
    });
    partes.push(`── Hoja «${hoja.name}» (${hoja.rowCount} filas) ──\n${filas.join("\n")}${hoja.rowCount > 400 ? "\n[…más filas]" : ""}`);
  });
  return `Libro de Excel con ${partes.length} hoja(s):\n${partes.join("\n\n")}`;
}

// resolver: el de archivos.js (bloquea carpetas del sistema y entiende "Descargas/…")
async function leerArchivo(ruta, resolver, desde = 0) {
  const abs = resolver(ruta);
  const st = await fs.stat(abs);
  if (st.isDirectory()) return `«${abs}» es una carpeta: usa listar_carpeta.`;
  if (st.size > MAX_MB * 1048576) return `El archivo pesa ${(st.size / 1048576).toFixed(0)} MB: es demasiado grande para leerlo (máx. ${MAX_MB} MB).`;
  const ext = path.extname(abs).toLowerCase();
  let texto;
  if (ext === ".pdf") texto = await leerPdf(abs);
  else if (ext === ".docx") texto = await leerDocx(abs);
  else if (ext === ".xlsx" || ext === ".xlsm") texto = await leerXlsx(abs);
  else if ([".txt", ".csv", ".md", ".json", ".xml", ".html", ".htm", ".log", ".tsv"].includes(ext)) texto = await fs.readFile(abs, "utf8");
  else if (ext === ".doc" || ext === ".xls") return `Los formatos antiguos ${ext} no se pueden leer por dentro. Ábrelo con abrir_programa y léelo con leer_ventana, o pide al usuario que lo guarde como ${ext}x.`;
  else return `No sé leer archivos ${ext || "sin extensión"} por dentro. Si es un documento, ábrelo con abrir_programa y léelo con leer_ventana o ver_pantalla.`;
  return `Archivo: ${abs}\n${recortar(texto, desde)}`;
}

module.exports = { leerArchivo };
