// 📂 → ☁️ YouAI Contabilidad: sube sola a la nube cada factura o extracto NUEVO de la carpeta de la gestoría.
// Sin IA ni clics: es código. La carpeta y desde qué fecha se configuran en el panel (gestoría → carpeta del mini PC);
// aquí solo hace falta que el operador tenga la sesión iniciada con un usuario de esa gestoría.
// Cada archivo se sube una sola vez (y la nube además descarta el mismo archivo o la misma factura repetida).
const fs = require("fs");
const path = require("path");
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
      }
    } catch (e) { log.warn?.("📂 contabilidad:", e.message); }
    finally { ocupado = false; }
  }

  setTimeout(vuelta, 60 * 1000);
  setInterval(vuelta, 10 * 60 * 1000);
}

module.exports = { iniciar };
