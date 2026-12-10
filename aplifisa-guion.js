// 🧭 Explorador de Aplifisa SIN IA (0 €): recorre los menús de la importación/exportación XML leyendo la estructura
// de las ventanas (UI Automation de Windows) y la sube a la nube, para escribir el guion fijo de importación.
// No confirma nada: abre menús y diálogos, los lee y los cierra con Escape.
// Se lanza dejando un archivo EXPLORAR.txt en Documentos\YouAI Aplifisa (con Aplifisa abierto en la empresa de pruebas).
const fs = require("fs");
const path = require("path");
const os = require("os");
const acciones = require("./executor");

const API = "https://europe-west3-droprag-4cb81.cloudfunctions.net/conta";
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const hacer = (n, a = {}) => acciones.ejecutarAccion(n, a, { confirmado: true, sinCaptura: true });
const refDe = (salida, re) => { for (const l of String(salida).split("\n")) { const m = l.match(/^\[(\d+)\]\s.*«([^»]*)»/); if (m && re.test(m[2])) return Number(m[1]); } return null; };

async function explorar({ tokenApp, gestoria, log = console }) {
  const informe = [];
  const subir = async (paso, texto) => {
    informe.push(`### ${paso}\n${texto}`);
    try {
      const tk = await tokenApp();
      await fetch(`${API}/diagnostico`, { method: "POST", headers: { Authorization: "Bearer " + tk, "Content-Type": "application/json" }, body: JSON.stringify({ gestoria, paso, texto: String(texto).slice(0, 15000) }) });
    } catch {}
  };
  const v = await hacer("listar_ventanas");
  await subir("ventanas abiertas", v.salida);
  const linea = String(v.salida).split("\n").find((l) => /aplifisa|contabilidad|gesti[oó]n fiscal/i.test(l) && !/youai|chrome|edge|explorador/i.test(l));
  const id = linea?.match(/id[=: ]+(-?\d+)/i)?.[1] || linea?.match(/\[(-?\d+)\]/)?.[1];
  if (!id) { await subir("fin", "No encuentro la ventana de Aplifisa abierta. Ábrela (en la empresa de pruebas) y vuelve a dejar EXPLORAR.txt."); return informe; }
  await hacer("activar_ventana", { id });
  await espera(800);
  let r = await hacer("leer_ventana", {}); await subir("ventana principal", r.salida);
  for (const [nombre, re] of [["Utilidades", /^utilidades$/i], ["Traspaso de Datos", /traspaso de datos/i], ["Importar de Fichero XML", /importar.*xml/i]]) {
    const ref = refDe(r.salida, re);
    if (!ref) { await subir(`no encuentro «${nombre}»`, r.salida); break; }
    await hacer("clic", { ref }); await espera(1500);
    r = await hacer("leer_ventana", {}); await subir(`tras pulsar «${nombre}»`, r.salida);
  }
  // Ventanas que se hayan abierto (diálogo de importación, selector de archivo…)
  const v2 = await hacer("listar_ventanas"); await subir("ventanas tras abrir la importación", v2.salida);
  for (let i = 0; i < 4; i++) { await hacer("pulsar_tecla", { tecla: "Escape" }); await espera(400); }
  await subir("fin", "Exploración terminada: no se ha importado ni cambiado nada.");
  log.log?.("🧭 aplifisa: exploración subida");
  return informe;
}

module.exports = { explorar };
