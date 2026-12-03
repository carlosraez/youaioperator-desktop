// ═══════════════════════════════════════════════════════════════════════════
// DropRAG Desktop — PRUEBA EN 2 MINUTOS
// Crea en Documentos una carpeta con facturas de EJEMPLO (PDF) para enseñar,
// en cualquier ordenador y sin instalar nada, cómo el operador las pasa a Excel.
// ═══════════════════════════════════════════════════════════════════════════
const fs = require("fs");
const path = require("path");

const FACTURAS = [
  { archivo: "factura-luz-noviembre.pdf", prov: "Eléctrica del Turia S.L. (ejemplo)", nif: "B00000001", num: "F-2026/1187", fecha: "04/11/2026", concepto: "Suministro eléctrico octubre", base: 184.3 },
  { archivo: "factura-papeleria.pdf", prov: "Papelería Ruzafa (ejemplo)", nif: "B00000002", num: "A-552", fecha: "08/11/2026", concepto: "Tóner y papel A4", base: 96.5 },
  { archivo: "factura-agua.pdf", prov: "Aguas del Barrio (ejemplo)", nif: "B00000003", num: "AG-3321", fecha: "12/11/2026", concepto: "Agua noviembre", base: 42.1, iva: 10 },
  { archivo: "factura-telefono.pdf", prov: "Telefonía Levante (ejemplo)", nif: "B00000004", num: "TL-90812", fecha: "15/11/2026", concepto: "Fibra y móvil noviembre", base: 59.9 },
  { archivo: "factura-asesoria.pdf", prov: "Asesores Marítim (ejemplo)", nif: "B00000005", num: "2026-311", fecha: "20/11/2026", concepto: "Asesoría laboral noviembre", base: 150 },
];
const EXTRA = { archivo: "factura-mensajeria.pdf", prov: "Mensajería Exprés Valencia (ejemplo)", nif: "B00000006", num: "MX-4410", fecha: "27/11/2026", concepto: "Envíos urgentes noviembre", base: 35.2 };

const eur = (n) => n.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";

// PDF mínimo de una página con texto (Helvetica, WinAnsi): legible por cualquier lector y por leer_archivo
function pdf(lineas) {
  const esc = (t) => t.replace(/€/g, "\x80").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  let y = 790;
  const ops = lineas.map(([txt, tam = 11, salto = 18]) => { const o = `BT /F1 ${tam} Tf 56 ${y} Td (${esc(txt)}) Tj ET`; y -= salto; return o; }).join("\n");
  const contenido = Buffer.from(ops, "latin1");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    null,
  ];
  const trozos = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets = [];
  let pos = trozos[0].length;
  objs.forEach((o, i) => {
    const cuerpo = o === null
      ? Buffer.concat([Buffer.from(`${i + 1} 0 obj\n<< /Length ${contenido.length} >>\nstream\n`, "latin1"), contenido, Buffer.from("\nendstream\nendobj\n", "latin1")])
      : Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, "latin1");
    offsets.push(pos);
    trozos.push(cuerpo);
    pos += cuerpo.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  trozos.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(trozos);
}

function factura(f) {
  const tipo = f.iva || 21;
  const iva = Math.round(f.base * tipo) / 100;
  return pdf([
    ["FACTURA DE EJEMPLO - DropRAG Desktop", 9, 30],
    [f.prov, 18, 22],
    [`NIF: ${f.nif}`, 11, 30],
    [`Factura n.º ${f.num}`, 13, 18],
    [`Fecha: ${f.fecha}`, 11, 18],
    ["Cliente: Tu empresa (ejemplo)", 11, 34],
    [`Concepto: ${f.concepto}`, 11, 30],
    [`Base imponible: ${eur(f.base)}`, 11, 18],
    [`IVA (${tipo} %): ${eur(iva)}`, 11, 18],
    [`TOTAL: ${eur(f.base + iva)}`, 14, 40],
    ["Documento ficticio creado para probar DropRAG Desktop.", 8, 12],
  ]);
}

function preparar(documentos) {
  const raiz = path.join(documentos, "DropRAG Prueba");
  const carpeta = path.join(raiz, "Facturas");
  fs.mkdirSync(carpeta, { recursive: true });
  for (const f of FACTURAS) {
    const ruta = path.join(carpeta, f.archivo);
    if (!fs.existsSync(ruta)) fs.writeFileSync(ruta, factura(f));
  }
  return { raiz, carpeta, excel: path.join(raiz, "Resumen facturas.xlsx") };
}

// Deja caer una factura nueva en la carpeta (para ver al operador saltar solo)
function otraFactura(documentos) {
  const carpeta = path.join(documentos, "DropRAG Prueba", "Facturas");
  fs.mkdirSync(carpeta, { recursive: true });
  let ruta = path.join(carpeta, EXTRA.archivo), n = 2;
  while (fs.existsSync(ruta)) ruta = path.join(carpeta, EXTRA.archivo.replace(".pdf", ` (${n++}).pdf`));
  fs.writeFileSync(ruta, factura(EXTRA));
  return ruta;
}

module.exports = { preparar, otraFactura };
