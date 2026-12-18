// 📼 Aplifisa SIN IA: la receta que Claude grabó haciendo el proceso a mano en Serragest (18-12-2026, empresa 999).
// Cada paso es un clic en un punto fijo de la pantalla (Contabilidad va MAXIMIZADA) o una tecla, y después se
// COMPRUEBA que ha salido lo que tenía que salir (título de ventana o texto leído con el OCR de Windows).
// Si algo no cuadra, se para y dice en qué paso: no pulsa a ciegas.
const fs = require("fs");
const path = require("path");
const os = require("os");

const BASE = path.join(os.homedir(), "Documents", "YouAI Aplifisa");
const CONFIGS = path.join(BASE, "configs");
const ACCESO = path.join(os.homedir(), "Desktop", "Pcont - Acceso directo.lnk");
const CONT = "^contcs$", PANEL = "^pcont$", APL = "^(contcs|pcont)$";
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sinAcentos = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Puntos grabados: fracción del monitor (x/1920, y/1080 en Serragest)
const P = {
  panelContabilidad: [0.0531, 0.2500],
  panelIniciar: [0.0719, 0.7870],
  utilidades: [0.1901, 0.0296],
  asientos: [0.0453, 0.0296],
  seleccionarEmpresa: [0.2276, 0.3324],
  buscadorEmpresa: [0.3401, 0.1546],
  botonSeleccionar: [0.2865, 0.7050],
  traspaso: [0.2151, 0.1120],
  exportarXml: [0.3828, 0.1583],
  botonExportar: [0.4177, 0.6213],
  capturaMasiva: [0.0839, 0.2194],
  desdeExcel: [0.1854, 0.2194],
  libroFacturas: [0.3323, 0.2405],
  leerConfig: [0.4011, 0.1750],
  rutaFichero: [0.2594, 0.1750],
  importar: [0.3839, 0.8157],
  previaImportar: [0.6104, 0.7814],
  previaCerrar: [0.7212, 0.7814],
  salirImportacion: [0.6146, 0.8157],
};
// Zonas que se leen con OCR [x1, y1, x2, y2]
const Z = {
  barraEmpresa: [0.0, 0.080, 0.45, 0.103],
  listadas: [0.41, 0.158, 0.58, 0.182],
  tituloImportacion: [0.19, 0.110, 0.81, 0.140],
  rutaElegida: [0.19, 0.200, 0.70, 0.228],
  subcuenta: [0.30, 0.300, 0.40, 0.325],
  cabeceraPrevia: [0.46, 0.213, 0.80, 0.240],
};

function crear(receta, log = console) {
  let pasoActual = "";
  const r = async (accion, a = {}, ms) => receta(accion, a, ms);
  async function paso(nombre, fn) {
    pasoActual = nombre;
    log.log?.(`📼 aplifisa: ${nombre}`);
    try { return await fn(); }
    catch (e) { const err = new Error(`${nombre}: ${String(e?.message || e).replace(/^RECETA:\s*/, "")}`); err.paso = nombre; throw err; }
  }
  const clic = (punto, texto, extra = {}) => r("receta_clic", { fx: punto[0], fy: punto[1], texto, proceso: APL, ...extra });
  const leer = async (z) => String((await r("receta_leer", { fx1: z[0], fy1: z[1], fx2: z[2], fy2: z[3] })).salida || "").replace(/\|/g, " ").replace(/\s+/g, " ").trim();
  const principal = () => ventana(CONT, "^CONTABILIDAD", 5000);
  const ventana = (proc, titulo, ms = 8000, maximizar = false) => r("receta_ventana", { proceso: proc, titulo, ms, maximizar }, ms + 5000);
  const tecla = (t) => r("receta_tecla", { tecla: t });
  const escribir = (t) => r("receta_escribir", { texto: t });
  const hay = async (proc, titulo) => { try { await ventana(proc, titulo, 600); return true; } catch { return false; } };

  // Aviso suelto de Aplifisa («Atención», «Contabilidad ...»): devuelve su texto, o "" si no hay
  async function aviso(ms = 1500) {
    try { await ventana(APL, "^(Atenci[oó]n|Contabilidad \\.\\.\\.|Informaci[oó]n|Confirmar|Aviso)", ms); }
    catch { return ""; }
    const t = await r("receta_texto_ventana");
    return String(t.salida || "") || "(aviso sin texto legible)";
  }
  async function cerrarAviso(boton = "Aceptar") { await r("receta_clic_texto", { texto: boton, proceso: APL }); await dormir(800); }

  // 1) Contabilidad abierta, maximizada y delante
  async function abrir() {
    await paso("Abrir Aplifisa Contabilidad", async () => {
      if (await hay(CONT, "^CONTABILIDAD")) { await ventana(CONT, "^CONTABILIDAD", 3000, true); return; }
      // Aplifisa abierto desde \\contaserver no arranca Contabilidad: se cierra y se abre por la unidad V:
      const rutas = (await r("receta_rutas", { proceso: PANEL })).rutas || [];
      if (rutas.some((x) => /^\\\\/.test(String(x)))) { await r("receta_cerrar", { proceso: APL }); await dormir(2000); }
      if (!(await hay(PANEL, "."))) {
        if (!fs.existsSync(ACCESO)) throw new Error(`no encuentro el acceso directo «${ACCESO}»`);
        await r("receta_abrir", { ruta: ACCESO });
        // Identificación de usuario (usuario «Usuario», sin contraseña): Enter = Acceder
        const t0 = Date.now();
        while (Date.now() - t0 < 40000) {
          if (await hay(PANEL, "Panel de Control")) break;
          if (await hay(PANEL, "Identificaci|Usuario|TeamSystem|^$")) {
            const txt = sinAcentos((await r("receta_texto_ventana")).salida);
            if (/identificacion de usuario/.test(txt)) { await tecla("Enter"); await dormir(4000); continue; }
          }
          await dormir(1500);
        }
      }
      const yaExiste = await aviso(1500);
      if (yaExiste) await cerrarAviso("Aceptar");
      await ventana(PANEL, "Panel de Control", 20000, true);
      await dormir(800);
      await r("receta_clic", { fx: P.panelContabilidad[0], fy: P.panelContabilidad[1], proceso: PANEL });
      await dormir(800);
      await r("receta_clic", { fx: P.panelIniciar[0], fy: P.panelIniciar[1], texto: "Iniciar", ancho: 0.12, proceso: PANEL });
      const t1 = Date.now();
      while (Date.now() - t1 < 90000) {
        if (await hay(CONT, "^CONTABILIDAD")) break;
        const a = await aviso(800);
        if (/unidad de red/i.test(sinAcentos(a))) throw new Error("Aplifisa dice que debe iniciarse desde una unidad de red (V:). Ábrelo desde «Pcont - Acceso directo».");
        if (a) throw new Error(`aviso al arrancar: ${a}`);
        await dormir(2000);
      }
      await ventana(CONT, "^CONTABILIDAD", 5000, true);
      await dormir(1000);
    });
  }

  // 2) Empresa activa = la que toca (se comprueba en la barra naranja)
  async function empresa(codigo, nombre, anio) {
    await paso(`Seleccionar la empresa ${codigo}`, async () => {
      await ventana(CONT, "^CONTABILIDAD", 3000, true);
      const barra = sinAcentos(await leer(Z.barraEmpresa));
      if (new RegExp(`empresa:?\\s*${codigo}\\b`).test(barra) && (!anio || barra.includes(String(anio)))) return;
      await clic(P.utilidades, "Utilidades", { ancho: 0.05 });
      await dormir(700);
      await clic(P.seleccionarEmpresa, "Seleccionar Empresa", { ancho: 0.12 });
      await ventana(CONT, "Selecci[oó]n de Empresa", 8000);
      await dormir(600);
      await clic(P.buscadorEmpresa);
      await tecla("Ctrl+a");
      // El filtro rápido busca por la razón social: las primeras palabras bastan
      const filtro = String(nombre || "").replace(/[.,]/g, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 3).join(" ").slice(0, 25);
      await escribir(filtro);
      await dormir(1500);
      const n = (await leer(Z.listadas)).match(/(\d+)\s*$/)?.[1];
      if (n !== "1") throw new Error(`al buscar «${filtro}» salen ${n ?? "?"} empresas, no una`);
      await clic(P.botonSeleccionar, "Seleccionar", { ancho: 0.06 });
      await dormir(2500);
      await ventana(CONT, "^CONTABILIDAD", 5000, true);
      const b2 = sinAcentos(await leer(Z.barraEmpresa));
      if (!new RegExp(`empresa:?\\s*${codigo}\\b`).test(b2)) throw new Error(`la barra de arriba no pone la empresa ${codigo}: «${b2}»`);
      if (anio && !b2.includes(String(anio))) throw new Error(`la empresa ${codigo} está abierta en otro ejercicio, no el ${anio} («${b2}»). Cámbialo en Aplifisa (Utilidades › Cambio de Ejercicio Contable) y vuelve a darle a ▶️`);
    });
  }

  // 3) Exportar la contabilidad a XML (todo el ejercicio)
  async function exportar({ codigo, nombre, archivo, anio }) {
    const destino = path.join(BASE, "exportaciones", archivo);
    await abrir();
    await empresa(codigo, nombre, anio);
    await paso("Exportar a fichero XML", async () => {
      try { fs.unlinkSync(destino); } catch {} // así no pregunta si reemplazar
      await clic(P.utilidades, "Utilidades", { ancho: 0.05 });
      await dormir(700);
      await clic(P.traspaso, "Traspaso", { ancho: 0.09 });
      await dormir(700);
      await clic(P.exportarXml, "Exportar a Fichero XML", { ancho: 0.11 });
      await ventana(CONT, "Exportaci[oó]n de datos", 8000);
      await dormir(800);
      await clic(P.botonExportar, "Exportar", { ancho: 0.07 });
      await ventana(CONT, "^Guardar como$", 15000);
      await dormir(600);
      await tecla("Ctrl+a");
      await escribir(destino);
      await tecla("Enter");
      const t0 = Date.now();
      let fin = "";
      while (Date.now() - t0 < 15 * 60e3) {
        fin = await aviso(2000);
        if (fin) break;
      }
      if (!/finalizada/i.test(fin)) throw new Error(`no sale «Exportación finalizada». Sale: ${fin || "nada"}`);
      await cerrarAviso("Aceptar");
      if (!fs.existsSync(destino) || fs.statSync(destino).size < 500) throw new Error(`no encuentro el fichero exportado ${destino}`);
    });
    return `Exportado ${archivo} (${Math.round(fs.statSync(destino).size / 1024)} KB).`;
  }

  // 4) Importar un Excel del panel (Libro de Facturas). Solo graba si la vista previa sale limpia.
  async function importar({ codigo, nombre, fichero, dImp }) {
    const tipo = /- ventas -/i.test(fichero) ? "VENTAS" : "COMPRAS";
    const dig = fichero.match(/- (\d+) - [^-]+\.xlsx$/i)?.[1] || "8";
    const config = path.join(CONFIGS, `${tipo} YOUAI ${dig}.XML`);
    if (!fs.existsSync(config)) throw Object.assign(new Error(`falta la configuración ${config}`), { paso: "Preparar" });
    const ruta = path.join(dImp, fichero);
    await abrir();
    await empresa(codigo, nombre);
    await paso("Abrir Importación de Libro de Facturas", async () => {
      await clic(P.asientos, "Asientos", { ancho: 0.05 });
      await dormir(700);
      await clic(P.capturaMasiva, "Captura Masiva", { ancho: 0.10 });
      await dormir(700);
      await clic(P.desdeExcel, "desde Excel", { ancho: 0.10 });
      await dormir(700);
      await clic(P.libroFacturas, "Libro de Facturas", { ancho: 0.07 });
      await dormir(2500);
      if (!/libro de facturas/.test(sinAcentos(await leer(Z.tituloImportacion)))) throw new Error("no se ha abierto «Importación de Libro de Facturas»");
    });
    await paso(`Cargar la configuración ${tipo} YOUAI ${dig}`, async () => {
      await principal();
      await clic(P.leerConfig, "Leer Configuraci", { ancho: 0.10 });
      await ventana(CONT, "^Abrir$", 8000);
      await tecla("Ctrl+a"); await escribir(config); await tecla("Enter");
      await dormir(1500);
      const a = await aviso(1000);
      if (a) { await cerrarAviso("Aceptar"); throw new Error(`Aplifisa no abre la configuración: ${a}`); }
      if (!/\d{6,}/.test(await leer(Z.subcuenta))) throw new Error("la configuración no ha rellenado la subcuenta");
    });
    await paso("Elegir el fichero", async () => {
      await principal();
      await clic(P.rutaFichero, "Ruta del Fichero", { ancho: 0.09 });
      await ventana(CONT, "^Abrir$", 8000);
      await tecla("Ctrl+a"); await escribir(ruta); await tecla("Enter");
      await dormir(1500);
      const a = await aviso(1000);
      if (a) { await cerrarAviso("Aceptar"); throw new Error(`Aplifisa no abre el fichero: ${a}`); }
      const leido = sinAcentos(await leer(Z.rutaElegida)).replace(/\s/g, "");
      if (!leido.includes(sinAcentos(fichero).replace(/\s/g, "").slice(0, 12))) throw new Error(`no veo el fichero elegido (leo «${leido}»)`);
    });
    let n = {};
    await paso("Vista previa", async () => {
      await principal();
      await clic(P.importar, "Importar", { ancho: 0.07 });
      const t0 = Date.now();
      let txt = "";
      while (Date.now() - t0 < 5 * 60e3) {
        const a = await aviso(800);
        if (a) { await cerrarAviso("Aceptar"); throw new Error(`aviso al leer el Excel: ${a}`); }
        txt = sinAcentos(await leer(Z.cabeceraPrevia));
        if (/correctos/.test(txt)) break;
        await dormir(1500);
      }
      const num = (et) => Number(txt.match(new RegExp(`${et}\\s*(\\d+)`))?.[1]);
      n = { revisar: num("revisar"), correctos: num("correctos"), duplicados: num("duplicados"), errores: num("con errores") };
      if (Object.values(n).some((x) => !Number.isFinite(x))) throw new Error(`no leo los contadores de la vista previa («${txt}»)`);
    });
    const resumen = `Revisar ${n.revisar} · Correctos ${n.correctos} · Duplicados ${n.duplicados} · Con errores ${n.errores}`;
    async function salirSinGrabar() {
      await principal();
      await clic(P.previaCerrar, "Cerrar", { ancho: 0.07 });
      await ventana(CONT, "^Atenci[oó]n", 6000);
      await cerrarAviso("Sí");
      await dormir(1000);
      await principal();
      await clic(P.salirImportacion, "Salir", { ancho: 0.06 });
      await dormir(1000);
    }
    if (n.revisar > 0 || n.errores > 0) {
      await paso("Cerrar sin grabar", salirSinGrabar);
      return { ok: false, mensaje: `No importado: la vista previa de Aplifisa da ${resumen}.` };
    }
    if (n.correctos === 0) {
      await paso("Cerrar (todo duplicado)", salirSinGrabar);
      return { ok: true, mensaje: `Nada nuevo: ya estaban todas en Aplifisa (${resumen}).` };
    }
    const avisos = [];
    await paso("Grabar en Aplifisa", async () => {
      await principal();
      await clic(P.previaImportar, "Importar", { ancho: 0.07 });
      // Lo que salga después (preguntas y avisos) se contesta leyéndolo: Sí a importar/generar, Aceptar a lo informativo
      const t0 = Date.now();
      let quieto = 0;
      while (Date.now() - t0 < 10 * 60e3 && quieto < 4) {
        const a = await aviso(2500);
        if (!a) { quieto++; continue; }
        quieto = 0;
        avisos.push(a);
        const s = sinAcentos(a);
        if (/error|no se ha podido|incorrect/.test(s)) { await cerrarAviso("Aceptar").catch(() => {}); throw new Error(`Aplifisa avisa: ${a}`); }
        if (/(desea|seguro|quiere).*(import|gener|grab|contabiliz)/.test(s)) await cerrarAviso("Sí");
        else if (/(desea|seguro|quiere).*salir/.test(s)) await cerrarAviso("Sí");
        else await cerrarAviso("Aceptar");
      }
      if (await hay(CONT, "^(Atenci|Contabilidad \\.\\.\\.)")) throw new Error("se ha quedado un aviso abierto");
      // Si sigue la pantalla de importación, se cierra
      await principal();
      if (/libro de facturas/.test(sinAcentos(await leer(Z.tituloImportacion)))) { await clic(P.salirImportacion, "Salir", { ancho: 0.06 }).catch(() => {}); await dormir(1000); }
    });
    return { ok: true, mensaje: `Importadas ${n.correctos} facturas (${resumen}).${avisos.length ? " Aplifisa dijo: " + avisos.join(" / ") : ""}` };
  }

  return { abrir, empresa, exportar, importar, paso: () => pasoActual };
}

module.exports = { crear };
