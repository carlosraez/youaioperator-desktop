// 📂 → ☁️ YouAI Contabilidad: sube sola a la nube cada factura o extracto NUEVO de la carpeta de la gestoría.
// Sin IA ni clics: es código. La carpeta y desde qué fecha se configuran en el panel (gestoría → carpeta del mini PC);
// aquí solo hace falta que el operador tenga la sesión iniciada con un usuario de esa gestoría.
// Cada archivo se sube una sola vez (y la nube además descarta el mismo archivo o la misma factura repetida).
const fs = require("fs");
const path = require("path");
const os = require("os");
const { rutaDeRed } = require("./executor/archivos");

const API = "https://europe-west3-droprag-4cb81.cloudfunctions.net/conta";
const EXT = /\.(pdf|jpe?g|png|webp|xml)$/i;
const PENDIENTES = "Facturas pendientes de contabilizar"; // carpeta única donde se dejan las que llegan por correo, Drive o WhatsApp
const limpio = (t) => String(t || "").replace(/[<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Sin nombre";

function iniciar({ tokenApp, userData, log = console }) {
  const fichero = path.join(userData, "contabilidad-enviados.json");
  let enviados = {};
  try { enviados = JSON.parse(fs.readFileSync(fichero, "utf8")); } catch {}
  const guardar = () => { try { fs.writeFileSync(fichero, JSON.stringify(enviados)); } catch {} };
  let ocupado = false;

  function recorrer(dir, nivel, out, desde) {
    if (nivel > 6 || out.length >= 300) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== PENDIENTES) recorrer(p, nivel + 1, out, desde); continue; }
      if (!EXT.test(e.name) || e.name.startsWith("~$")) continue;
      let st;
      try { st = fs.statSync(p); } catch { continue; }
      if (st.mtimeMs < desde || st.size < 3000 || st.size > 20e6) continue;
      out.push({ ruta: p, mtime: Math.round(st.mtimeMs), size: st.size });
    }
  }

  async function vuelta() {
    if (ocupado) return;
    ocupado = true;
    try {
      const t = await tokenApp().catch(() => null);
      if (!t) return;
      const r = await fetch(API + "/minipc", { headers: { Authorization: "Bearer " + t } });
      if (!r.ok) return;
      const { carpetas } = await r.json();
      for (const c of carpetas || []) {
        const raiz = rutaDeRed(String(c.ruta || ""));
        if (!raiz || !fs.existsSync(raiz)) { log.warn?.("📂 contabilidad: no veo la carpeta", raiz); continue; }
        const desde = new Date(c.desde || Date.now()).getTime();
        const archivos = [];
        recorrer(raiz, 0, archivos, desde);
        let subidos = 0;
        for (const a of archivos) {
          const k = `${c.gestoria}|${a.ruta}|${a.mtime}|${a.size}`;
          if (enviados[k]) continue;
          const rel = path.relative(raiz, a.ruta);
          const tk = await tokenApp();
          const res = await fetch(API + "/documento", {
            method: "POST",
            headers: { Authorization: "Bearer " + tk, "Content-Type": "application/json" },
            body: JSON.stringify({ gestoria: c.gestoria, nombre: path.basename(a.ruta), base64: fs.readFileSync(a.ruta).toString("base64"),
              contexto: `Archivo dejado en la carpeta de la gestoría: ${rel}`, origen: { tipo: "carpeta", ruta: rel } }),
          }).catch(() => null);
          // Leído, o rechazado para siempre (vacío, enorme, tipo raro): no se vuelve a intentar. Errores pasajeros: sí.
          if (res && (res.ok || [400, 413].includes(res.status))) { enviados[k] = Date.now(); guardar(); subidos++; }
        }
        if (subidos) log.log?.(`📂 contabilidad: ${subidos} documento(s) nuevos de ${raiz} subidos a ${c.gestoria}`);
        // 🏢 Listados de empresas (Contabilidad) y autónomos (Fiscal) que el operador exporta cada semana a
        // Escritorio\YouAI listados: se suben y la nube da de alta las nuevas. Luego se mueven a «enviados».
        try {
          const dirL = path.join(os.homedir(), "Desktop", "YouAI listados");
          if (fs.existsSync(dirL)) {
            for (const n of fs.readdirSync(dirL).filter((x) => /\.(pdf|csv|txt)$/i.test(x))) {
              const tk = await tokenApp();
              const r = await fetch(`${API}/empresas-listado`, { method: "POST", headers: { Authorization: "Bearer " + tk, "Content-Type": "application/json" },
                body: JSON.stringify({ gestoria: c.gestoria, nombre: n, programa: /fiscal|aut[oó]nom/i.test(n) ? "fiscal" : "contabilidad", base64: fs.readFileSync(path.join(dirL, n)).toString("base64") }) });
              if (r.ok) {
                const enviados = path.join(dirL, "enviados");
                fs.mkdirSync(enviados, { recursive: true });
                fs.renameSync(path.join(dirL, n), path.join(enviados, `${new Date().toISOString().slice(0, 10)} ${n}`));
                const d = await r.json();
                log.log?.(`🏢 contabilidad: listado ${d.programa}: ${d.filas} filas, ${d.nuevas?.length || 0} nuevas`);
              }
            }
          }
        } catch (e) { log.warn?.("🏢 contabilidad:", e.message); }
        // 🤖 Aplifisa automático. Carpeta Documentos\YouAI Aplifisa (el operador trabaja ahí con sus tareas programadas):
        //  · exportar.txt → empresas con facturas nuevas: el operador exporta su XML de Aplifisa a «exportaciones»
        //  · exportaciones\*.xml → se suben (la nube aprende qué ya está metido y prepara el fichero) → «exportaciones\enviados»
        //  · importar\*.xml → ficheros listos: el operador los importa y los mueve a «importar\hechos» o «importar\error»
        try { await aplifisa(c.gestoria); } catch (e) { log.warn?.("🤖 aplifisa:", e.message); }
        // 📦 Lo que llegó por correo, Drive o WhatsApp: se guarda el original en «Facturas pendientes de contabilizar\<empresa>»
        try {
          const tk = await tokenApp();
          const p = await fetch(`${API}/minipc/archivar?gestoria=${encodeURIComponent(c.gestoria)}`, { headers: { Authorization: "Bearer " + tk } });
          const { pendientes = [] } = p.ok ? await p.json() : {};
          for (const d of pendientes) {
            const r = await fetch(`${API}/minipc/original?gestoria=${encodeURIComponent(c.gestoria)}&id=${encodeURIComponent(d.id)}`, { headers: { Authorization: "Bearer " + tk } });
            if (!r.ok) continue;
            const dir = path.join(raiz, PENDIENTES, limpio(d.empresa));
            fs.mkdirSync(dir, { recursive: true });
            let destino = path.join(dir, limpio(d.nombre).replace(/ +\./g, "."));
            if (fs.existsSync(destino)) { const ext = path.extname(destino); destino = destino.slice(0, -ext.length || undefined) + ` (${d.id.slice(0, 5)})` + ext; }
            fs.writeFileSync(destino, Buffer.from(await r.arrayBuffer()));
            await fetch(`${API}/minipc/archivado`, { method: "POST", headers: { Authorization: "Bearer " + tk, "Content-Type": "application/json" }, body: JSON.stringify({ gestoria: c.gestoria, id: d.id, ruta: path.relative(raiz, destino) }) });
          }
          if (pendientes.length) log.log?.(`📦 contabilidad: ${pendientes.length} original(es) guardados en ${PENDIENTES}`);
        } catch (e) { log.warn?.("📦 contabilidad:", e.message); }
        // 📎 Las facturas de antes que ya estaban en la carpeta pero sin copia en la nube: se vuelven a subir
        //    (solo la copia, no se leen otra vez) para poder verlas con el 📄 del panel
        try {
          const tk = await tokenApp();
          const p = await fetch(`${API}/minipc/sincopia?gestoria=${encodeURIComponent(c.gestoria)}`, { headers: { Authorization: "Bearer " + tk } });
          const { faltan = [] } = p.ok ? await p.json() : {};
          let n = 0;
          for (const d of faltan) {
            const f = path.join(raiz, String(d.ruta));
            if (!path.resolve(f).startsWith(path.resolve(raiz)) || !fs.existsSync(f)) {
              await fetch(`${API}/minipc/sincopia/noesta`, { method: "POST", headers: { Authorization: "Bearer " + tk, "Content-Type": "application/json" }, body: JSON.stringify({ gestoria: c.gestoria, id: d.id }) }).catch(() => {});
              continue;
            }
            const st = fs.statSync(f); if (st.size > 20e6) continue;
            const r = await fetch(`${API}/documento/copia`, { method: "POST", headers: { Authorization: "Bearer " + tk, "Content-Type": "application/json" },
              body: JSON.stringify({ gestoria: c.gestoria, id: d.id, base64: fs.readFileSync(f).toString("base64") }) }).catch(() => null);
            if (r?.ok) n++;
          }
          if (n) log.log?.(`📎 contabilidad: ${n} factura(s) antiguas subidas para verlas en el panel`);
        } catch (e) { log.warn?.("📎 contabilidad:", e.message); }
      }
    } catch (e) { log.warn?.("📂 contabilidad:", e.message); }
    finally { ocupado = false; }
  }

  async function aplifisa(gestoria) {
    const base = path.join(os.homedir(), "Documents", "YouAI Aplifisa");
    const dExp = path.join(base, "exportaciones"), dImp = path.join(base, "importar");
    for (const d of [dExp, path.join(dExp, "enviados"), dImp, path.join(dImp, "hechos"), path.join(dImp, "error")]) fs.mkdirSync(d, { recursive: true });
    const tk = await tokenApp();
    const H = { Authorization: "Bearer " + tk, "Content-Type": "application/json" };
    const q = `gestoria=${encodeURIComponent(gestoria)}`;
    // 1) Subir las exportaciones que haya dejado el operador. Nombre: «<código> - <nombre> - <contabilidad|fiscal>.xml»
    for (const n of fs.readdirSync(dExp).filter((x) => /\.xml$/i.test(x))) {
      const [codigo, , prog] = n.replace(/\.xml$/i, "").split(" - ");
      const r = await fetch(`${API}/calibrar`, { method: "POST", headers: H, body: JSON.stringify({ gestoria, codigo, programa: prog || "contabilidad", auto: true, base64: fs.readFileSync(path.join(dExp, n)).toString("base64") }) }).catch(() => null);
      const d = r ? await r.json().catch(() => ({})) : {};
      if (r && r.ok) { fs.renameSync(path.join(dExp, n), path.join(dExp, "enviados", `${new Date().toISOString().slice(0, 10)} ${n}`)); log.log?.(`🤖 aplifisa: exportación ${n} leída · ${d.yaMarcadas || 0} ya estaban · fichero: ${d.auto?.asientos ?? "-"}`); }
      else if (r && r.status === 404) { fs.renameSync(path.join(dExp, n), path.join(dExp, "enviados", `NO ENCONTRADA ${n}`)); log.warn?.("🤖 aplifisa:", d.error); }
    }
    // 2) Resultados del operador: importar\hechos y importar\error (el id va al final del nombre: «… - <id>.xml»)
    for (const [dir, ok] of [[path.join(dImp, "hechos"), true], [path.join(dImp, "error"), false]]) {
      for (const n of fs.readdirSync(dir).filter((x) => /\.(xml|xlsx)$/i.test(x))) {
        const id = n.replace(/\.(xml|xlsx)$/i, "").split(" - ").pop();
        let mensaje = ""; try { mensaje = fs.readFileSync(path.join(dir, n.replace(/\.(xml|xlsx)$/i, ".txt")), "utf8"); } catch {}
        const r = await fetch(`${API}/minipc/aplifisa/resultado`, { method: "POST", headers: H, body: JSON.stringify({ gestoria, id, ok, mensaje, nombre: n }) }).catch(() => null);
        if (r && r.ok) { const env = path.join(dir, "enviados"); fs.mkdirSync(env, { recursive: true }); fs.renameSync(path.join(dir, n), path.join(env, n)); }
      }
    }
    // 🧭 Exploración de Aplifisa (sin IA) si alguien ha dejado EXPLORAR.txt
    const marca = path.join(base, "EXPLORAR.txt");
    if (fs.existsSync(marca)) {
      fs.renameSync(marca, path.join(base, `EXPLORADO ${new Date().toISOString().slice(0, 16).replace(":", "h")}.txt`));
      try { await require("./aplifisa-guion").explorar({ tokenApp, gestoria, log }); } catch (e) { log.warn?.("🧭 aplifisa:", e.message); }
    }
    // 3) Qué exportar y qué importar ahora
    const r = await fetch(`${API}/minipc/aplifisa?${q}`, { headers: H }).catch(() => null);
    if (!r || !r.ok) return;
    const { activo, exportar = [], importar = [] } = await r.json();
    if (activo) fs.writeFileSync(path.join(base, "exportar.txt"), exportar.map((e) => `${e.codigo} - ${limpio(e.nombre)} - ${e.programa}`).join("\r\n") + (exportar.length ? "\r\n" : ""));
    const yaEstan = new Set([...fs.readdirSync(dImp), ...fs.readdirSync(path.join(dImp, "hechos")), ...fs.readdirSync(path.join(dImp, "error"))].map((x) => x.replace(/\.(xml|xlsx)$/i, "").split(" - ").pop()));
    for (const i of importar) {
      if (yaEstan.has(i.id)) continue;
      // 📗 Pase por Excel (Libro de Facturas): un fichero de compras y/o uno de ventas.
      // Nombre: «<código> - <nombre> - compras|ventas - <dígitos> - <id>.xlsx» → el guion sabe qué configuración «COMPRAS/VENTAS YOUAI <dígitos>» cargar
      if (i.formato === "excel") {
        for (const t of i.ficheros || []) {
          const f = await fetch(`${API}/minipc/aplifisa/fichero?${q}&id=${encodeURIComponent(i.id)}&tipo=${t}`, { headers: H });
          if (!f.ok) continue;
          fs.writeFileSync(path.join(dImp, `${i.codigo || "SINCODIGO"} - ${limpio(i.nombre)} - ${t} - ${i.digitos || 8} - ${i.id}.xlsx`), Buffer.from(await f.arrayBuffer()));
        }
        log.log?.(`🤖 aplifisa: Excel listo para importar (${i.nombre}, ${i.asientos} facturas)`);
        continue;
      }
      const f = await fetch(`${API}/minipc/aplifisa/fichero?${q}&id=${encodeURIComponent(i.id)}`, { headers: H });
      if (!f.ok) continue;
      fs.writeFileSync(path.join(dImp, `${i.codigo} - ${limpio(i.nombre)} - ${i.programa} - ${i.id}.xml`), Buffer.from(await f.arrayBuffer()));
      log.log?.(`🤖 aplifisa: fichero listo para importar (${i.nombre}, ${i.asientos})`);
    }
  }

  setTimeout(vuelta, 60 * 1000);
  setInterval(vuelta, 10 * 60 * 1000);
}

module.exports = { iniciar };
