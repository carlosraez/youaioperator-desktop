// 📂 → ☁️ YouAI Contabilidad: sube sola a la nube cada factura o extracto NUEVO de la carpeta de la gestoría.
// Sin IA ni clics: es código. La carpeta y desde qué fecha se configuran en el panel (gestoría → carpeta del mini PC);
// aquí solo hace falta que el operador tenga la sesión iniciada con un usuario de esa gestoría.
// Cada archivo se sube una sola vez (y la nube además descarta el mismo archivo o la misma factura repetida).
const fs = require("fs");
const path = require("path");
const os = require("os");
const { rutaDeRed } = require("./executor/archivos");

const API = "https://europe-west3-droprag-4cb81.cloudfunctions.net/conta";
// 🟣 Marthina: el programa de la gestoría. El robot le sube lo que saca de Aplifisa (diarios, libros registro, contactos)
const MARTHINA = "https://marthina.ai/panel/api/robot/aplifisa";
// ⏱️ Toda llamada al panel tiene un límite: si no contesta, se sigue (y se reintenta en la siguiente vuelta)
const fetch = (u, o = {}) => globalThis.fetch(u, { signal: AbortSignal.timeout(/\/calibrar/.test(String(u)) ? 180000 : 45000), ...o });
const EXT = /\.(pdf|jpe?g|png|webp|xml)$/i;
const PENDIENTES = "Facturas pendientes de contabilizar"; // carpeta única donde se dejan las que llegan por correo, Drive o WhatsApp
const limpio = (t) => String(t || "").replace(/[<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Sin nombre";

function iniciar({ tokenApp, userData, log = console, encolar = null, receta = null }) {
  // 📼 En Windows, Aplifisa se hace con la RECETA GRABADA (sin IA, pasos fijos comprobados). La IA solo si no hay receta.
  const guion = receta && process.platform === "win32" && !process.env.YOUAI_SIN_RECETA ? require("./aplifisa-receta").crear(receta, log) : null;
  let colaGuion = Promise.resolve();
  // 🤖 Tareas de Aplifisa que el operador hace solo cuando la gestoría pulsa ▶️ en el panel (ver «ÓRDENES DEL PANEL» abajo)
  const enCurso = new Map();   // clave → { id, tipo, gestoria, nif, desde }
  const nifDeExp = {};         // id de la exportación del panel → NIF de la empresa
  const resumenes = {};        // id de la exportación del panel → lo que contó el operador al importarla
  const porConfirmar = [];     // empresas recién importadas: hay que volver a exportar para que el panel confirme
  const terminadas = new Set(); // tareas acabadas (bien o mal): no se repiten solas; para reintentar, otro ▶️ en el panel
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
        if (!encolar) { try { await aplifisa(c.gestoria); } catch (e) { log.warn?.("🤖 aplifisa:", e.message); } } // con órdenes del panel lo hace «rapido» cada minuto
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
    // 🟣 Primero a Marthina (si esa gestoría está conectada; si no, no pasa nada)
    const aMarthina = async (cuerpo) => {
      const rm = await fetch(MARTHINA + "/subir", { method: "POST", headers: H, body: JSON.stringify({ gestoria, ...cuerpo }) }).catch(() => null);
      const dm = rm ? await rm.json().catch(() => ({})) : {};
      if (rm?.ok) log.log?.(`🟣 marthina: ${cuerpo.nombre} → ${dm.msg || `${dm.telefonos ?? 0} teléfonos y ${dm.correos ?? 0} correos`}`);
      else if (rm && rm.status !== 403) log.warn?.(`🟣 marthina: ${cuerpo.nombre}: ${dm.error || rm.status}`);
      return !!rm?.ok;
    };
    for (const n of fs.readdirSync(dExp).filter((x) => /\.xml$/i.test(x))) {
      const [codigo0] = n.split(" - ");
      if (!subidosMarthina.has(n)) { await aMarthina({ codigo: codigo0, nombre: n, base64: fs.readFileSync(path.join(dExp, n)).toString("base64") }); subidosMarthina.add(n); }
    }
    // Libros registro (programa Fiscal) y listados de contactos: solo para Marthina. Nombre: «<código> - <nombre> - libros - <lo que sea>.xlsx» o «contactos - <programa>.xlsx|csv»
    const dMar = path.join(base, "marthina");
    fs.mkdirSync(path.join(dMar, "enviados"), { recursive: true });
    for (const n of fs.readdirSync(dMar).filter((x) => /\.(xlsx|xls|csv|xml)$/i.test(x))) {
      const contactos = /^contactos/i.test(n), [codigo1] = n.split(" - ");
      const ok = await aMarthina({ tipo: contactos ? "contactos" : "libros", codigo: contactos ? undefined : codigo1, nombre: n, base64: fs.readFileSync(path.join(dMar, n)).toString("base64") });
      if (ok) fs.renameSync(path.join(dMar, n), path.join(dMar, "enviados", `${new Date().toISOString().slice(0, 10)} ${n}`));
    }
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
        if (!mensaje) mensaje = resumenes[id] || "";
        const r = await fetch(`${API}/minipc/aplifisa/resultado`, { method: "POST", headers: H, body: JSON.stringify({ gestoria, id, ok, mensaje, nombre: n }) }).catch(() => null);
        if (r && r.ok) {
          const env = path.join(dir, "enviados"); fs.mkdirSync(env, { recursive: true }); fs.renameSync(path.join(dir, n), path.join(env, n));
          // Importada: se vuelve a exportar esa empresa para que el panel confirme factura a factura lo que entró
          const [codigo, nombre] = n.split(" - ");
          if (ok && codigo && !porConfirmar.some((x) => x.codigo === codigo)) porConfirmar.push({ gestoria, codigo, nombre, id });
        }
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
    const { activo, exportar = [], importar = [], ordenes = [] } = await r.json();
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
    return { ordenes, importar, dImp, dExp };
  }

  // ═══ ÓRDENES DEL PANEL ═════════════════════════════════════════════════════════════════════════════
  // La gestoría pulsa ▶️ en el panel → aquí se convierte en tareas del operador, que hace los clics en Aplifisa
  // mirando la pantalla. Nadie escribe nada. Lo que pasa se cuenta en la tarjeta de la empresa del panel.
  //   1) EXPORTAR la empresa → el XML se sube solo → el panel compara y prepara el Excel con lo nuevo
  //   2) IMPORTAR ese Excel (solo si la vista previa de Aplifisa sale limpia)
  //   3) Volver a EXPORTAR → el panel confirma factura a factura lo que entró
  const limpioNombre = (t) => limpio(t).replace(/-/g, " ").replace(/\s+/g, " ").trim();
  const NO_TOCAR = `
NORMAS (no te las saltes nunca):
- Trabajas sin nadie delante. Mira la pantalla antes de cada clic y comprueba después que ha pasado lo que esperabas.
- Solo esta empresa. Antes de exportar o importar, la barra de arriba de Aplifisa tiene que poner su código y su nombre. Si no coincide, PARA y pregunta.
- No borres nada, no cambies configuraciones, no toques otras empresas ni otros programas.
- Si Aplifisa saca «Acceso a memoria fallido», «Reinicie la aplicación» o se queda en blanco: pulsa Aceptar, ciérralo, ábrelo otra vez y sigue desde el paso 1 (es un fallo suyo, no tuyo).
- Si Aplifisa pide usuario o contraseña, o sale algo que no esperas (un error, un aviso raro, una ventana desconocida), PARA y pregunta con preguntar_usuario contando qué ves. No improvises.
- Al terminar, contesta en una o dos frases qué has hecho y qué ha salido.`;
  const abrir = (e) => `Mira primero si Aplifisa ya está abierto: puede estar MINIMIZADO como una barrita pequeña encima de la barra de tareas, o en la barra de tareas; si lo está, ábrelo desde ahí y maximízalo. Solo si no está abierto, ábrelo con el acceso directo «Pcont» del escritorio → Contabilidad. Si sale «Ya existe una instancia», pulsa Aceptar y busca la ventana que ya estaba abierta. Elige la empresa con Utilidades › Seleccionar Empresa Activa: código ${e.codigo} (${e.nombre}).`;
  function tareaExportar(g, e, motivo, anio) {
    const archivo = `${e.codigo} - ${limpioNombre(e.nombre)} - ${e.programa || "contabilidad"}.xml`;
    return {
      instrucciones: `Exporta de Aplifisa la contabilidad de la empresa ${e.codigo} ${e.nombre}${anio ? `, ejercicio ${anio}` : ""}.
1. ${abrir(e)}
2. Comprueba en la barra de arriba que pone ${e.codigo}, ${e.nombre}${anio ? ` y el ejercicio ${anio}` : ""}.
3. Utilidades › Traspaso de Datos › Exportar a Fichero XML. Déjalo todo marcado, el ejercicio entero.
4. Guárdalo en la carpeta ${path.join(os.homedir(), "Documents", "YouAI Aplifisa", "exportaciones")} con el nombre exacto «${archivo}». Si ya existe, reemplázalo. TRUCO: en el cuadro «Nombre» de la ventana de guardar escribe la ruta completa ${path.join(os.homedir(), "Documents", "YouAI Aplifisa", "exportaciones", archivo)} y pulsa enter.
5. Comprueba con listar_carpeta que el archivo está ahí. No importes nada.${NO_TOCAR}`,
      archivo, regla: `Aplifisa · exportar ${e.nombre}`, motivo,
    };
  }
  function tareaImportar(i, ficheros, dImp) {
    const pasos = ficheros.map((f, n) => {
      const tipo = /- ventas -/i.test(f) ? "VENTAS" : "COMPRAS";
      return `FICHERO ${n + 1} (${tipo.toLowerCase()}): ${path.join(dImp, f)}
   a) Menú Asientos › Captura Masiva › Importación desde Excel › Libro de Facturas. Se abre «Importación de Libro de Facturas».
   b) Pulsa «Leer Configuración». Se abre una ventana para elegir archivo: en el cuadro «Nombre» escribe ${tipo} YOUAI ${i.digitos || 8} y pulsa enter. Si no lo encuentra, ve a la carpeta V:\\contcs\\configs\\excel\\facturas y elige «${tipo} YOUAI ${i.digitos || 8}».
   c) Comprueba que se han rellenado los números de columna (Fecha Expedición, Nº Factura, Nombre…) y que «Tipo de Facturas» pone ${tipo === "VENTAS" ? "Ventas" : "Compras"}.
   d) Pulsa «Ruta del Fichero». En la ventana de elegir archivo, en el cuadro «Nombre» escribe la RUTA COMPLETA: ${path.join(dImp, f)} y pulsa enter.
   e) Pulsa «Importar». Sale la vista previa «Importación de Apuntes» con los números de Revisar, Correctos, Duplicados y Con errores.
   f) Si hay alguno en «Con errores» o en «Revisar»: NO grabes. Cancela, mueve el fichero a ${path.join(dImp, "error")} con mover_archivos y apunta qué salió.
   g) Si todo está en Correctos (los Duplicados ya estaban: Aplifisa los salta): graba. Después mueve el fichero a ${path.join(dImp, "hechos")} con mover_archivos.`;
    }).join("\n");
    return {
      instrucciones: `Importa en Aplifisa las facturas nuevas de la empresa ${i.codigo} ${i.nombre} (${i.asientos || "?"} facturas).
1. ${abrir(i)} Comprueba en la barra naranja de arriba que pone ${i.codigo} y ${i.nombre}.
2. Por cada fichero, en orden:
${pasos}
3. Termina diciendo cuántas se importaron y los números de factura que salieron como Duplicados.
TRUCO: en cualquier ventana de abrir o guardar archivo, escribe la ruta completa en el cuadro «Nombre» y pulsa enter: es más seguro que ir carpeta por carpeta.${NO_TOCAR}`,
      regla: `Aplifisa · importar ${i.nombre}`, motivo: `El panel tiene ${i.asientos || ""} facturas listas para meter`,
    };
  }
  // 🟣 Lo que pide Marthina. Programa Fiscal (autónomos): sus libros registro en Excel con el formato de Hacienda.
  const abrirFiscal = (e) => `Mira primero si el programa GESTIÓN FISCAL de Aplifisa ya está abierto (barra verde arriba); si lo está, ábrelo desde la barra de tareas y maximízalo. Si no, ábrelo con el acceso directo «Pcont» del escritorio → icono «Gestión Fiscal» → Iniciar aplicación. Si sale «Ya existe una instancia», pulsa Aceptar y busca la ventana que ya estaba abierta.${e ? ` Elige la empresa con Utilidades › Seleccionar Empresa Activa: código ${e.codigo} (${e.nombre}).` : ""}`;
  function tareaLibrosFiscal(e, dMar) {
    const pre = `${e.codigo} - ${limpioNombre(e.nombre)} - libros`;
    return {
      instrucciones: `Saca de Aplifisa (programa Gestión Fiscal) los libros registro del ejercicio ${e.anio} del autónomo ${e.codigo} ${e.nombre}, en Excel con el formato de la AEAT.
1. ${abrirFiscal(e)}
2. Comprueba en la barra de arriba que pone ${e.codigo} y ${e.nombre}, y el ejercicio ${e.anio} (si no, cámbialo con la lupa de Ejercicio).
3. Menú «Listados y Libros» › «Libros oficiales IRPF/IVA» (o «Libros oficiales de IVA» si no está). Busca la opción de libros con el FORMATO DE LA AEAT / Excel.
4. Saca, del 1 de enero al 31 de diciembre de ${e.anio}, el libro de INGRESOS (facturas expedidas) y el de GASTOS (facturas recibidas). Si hay libro de bienes de inversión, sácalo también.
5. Guárdalos en la carpeta ${dMar} con estos nombres exactos: «${pre} - ingresos.xlsx», «${pre} - gastos.xlsx» (y «${pre} - bienes.xlsx»). Si no deja elegir Excel, PARA y pregunta.
6. Comprueba con listar_carpeta que están. No cambies nada en Aplifisa.${NO_TOCAR}`,
      regla: `Aplifisa Fiscal · libros de ${e.nombre}`, motivo: "Marthina no tiene todavía su contabilidad",
    };
  }
  function tareaContactos(prog, dMar) {
    const nombre = `contactos - ${prog}.xlsx`;
    return {
      instrucciones: `Saca de Aplifisa (programa ${prog === "fiscal" ? "Gestión Fiscal" : "Contabilidad"}) la lista de TODAS las empresas y autónomos con su NIF, teléfono, móvil y correo electrónico.
1. ${prog === "fiscal" ? abrirFiscal(null) : "Abre Aplifisa Contabilidad (acceso directo «Pcont» del escritorio → Contabilidad), o usa la ventana que ya esté abierta."}
2. Menú «Ficheros» › «Empresas». Busca el listado o la impresión de empresas y elige sacarlo a Excel (o a un archivo CSV/texto si no hay Excel), con todas las empresas y las columnas de NIF, teléfonos y correo.
3. Guárdalo en la carpeta ${dMar} con el nombre «${nombre}» (o «contactos - ${prog}.csv»).
4. Comprueba con listar_carpeta que está. No cambies ninguna ficha.${NO_TOCAR}`,
      regla: `Aplifisa · contactos (${prog})`, motivo: "Marthina no tiene el teléfono ni el correo de los clientes",
    };
  }
  async function tareasMarthina(gestoria) {
    const tk = await tokenApp().catch(() => null); if (!tk) return [];
    const r = await fetch(`${MARTHINA}?gestoria=${encodeURIComponent(gestoria)}`, { headers: { Authorization: "Bearer " + tk } }).catch(() => null);
    if (!r?.ok) return [];
    return (await r.json().catch(() => ({}))).tareas || [];
  }
  async function estadoPanel(gestoria, empresa, paso, estado, texto) {
    if (!empresa) return;
    try {
      const tk = await tokenApp();
      await fetch(`${API}/minipc/orden/estado`, { method: "POST", headers: { Authorization: "Bearer " + tk, "Content-Type": "application/json" }, body: JSON.stringify({ gestoria, empresa, paso, estado, texto }) });
    } catch {}
  }
  function poner(clave, t, extra) {
    const id = "apl-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
    if (terminadas.has(clave)) return;
    const conGuion = guion && (extra.tipo === "exportar" || (extra.ficheros || []).every((f) => /\.xlsx$/i.test(f)));
    if (conGuion) {
      enCurso.set(clave, { id, desde: Date.now(), ...extra });
      estadoPanel(extra.gestoria, extra.nif, extra.tipo, "en cola", t.regla);
      log.log?.(`📼 aplifisa: en cola (receta) · ${t.regla}`);
      colaGuion = colaGuion.then(() => correrGuion(id, extra)).catch((e) => log.warn?.("📼 aplifisa:", e.message));
      return;
    }
    if (!encolar) return;
    enCurso.set(clave, { id, desde: Date.now(), ...extra });
    encolar({ id, reglaId: "aplifisa", regla: t.regla, instrucciones: t.instrucciones, motivo: t.motivo });
    estadoPanel(extra.gestoria, extra.nif, extra.tipo, "en cola", t.regla);
    log.log?.(`🤖 aplifisa: tarea en cola · ${t.regla}`);
  }
  // 📼 Hace la tarea con la receta y lo cuenta al panel igual que si fuera el operador (anotado)
  async function correrGuion(id, v) {
    anotado({ id, estado: "trabajando" });
    try {
      if (v.tipo === "exportar") {
        const m = await guion.exportar({ codigo: v.codigo, nombre: v.nombre, archivo: v.archivo, anio: v.anio });
        return anotado({ id, estado: "hecho", resumen: m });
      }
      const msgs = []; let todoOk = true;
      for (const f of v.ficheros || []) {
        const res = await guion.importar({ codigo: v.codigo, nombre: v.nombre, fichero: f, dImp: v.dImp });
        const dest = path.join(v.dImp, res.ok ? "hechos" : "error");
        fs.mkdirSync(dest, { recursive: true });
        fs.writeFileSync(path.join(dest, f.replace(/\.xlsx$/i, ".txt")), res.mensaje);
        fs.renameSync(path.join(v.dImp, f), path.join(dest, f));
        msgs.push(res.mensaje); if (!res.ok) todoOk = false;
      }
      anotado({ id, estado: todoOk ? "hecho" : "error", resumen: msgs.join(" ") });
    } catch (e) {
      log.warn?.("📼 aplifisa:", e.message);
      anotado({ id, estado: "error", resumen: `El robot se ha parado en «${e.paso || guion.paso()}» y no ha tocado nada más: ${String(e.message || e).replace(/^[^:]+:\s*/, "")}` });
    }
  }
  const ocupadoCon = (pred) => [...enCurso.values()].some(pred);
  // 🔒 Candado: el robot solo toca las empresas de «empresas-permitidas.txt» (códigos de Aplifisa, uno por línea, o TODAS).
  // Si el archivo no existe, SOLO la 999 (empresa de pruebas). Las demás órdenes se quedan esperando y el panel lo dice.
  function permitida(codigo) {
    let t = "";
    try { t = fs.readFileSync(path.join(os.homedir(), "Documents", "YouAI Aplifisa", "empresas-permitidas.txt"), "utf8"); } catch { t = "999"; }
    const l = t.split(/[\r\n,;]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
    return l.includes("TODAS") || l.includes(String(codigo || "").trim().toUpperCase());
  }
  const avisadas = new Set();
  const subidosMarthina = new Set(); // exportaciones ya subidas a Marthina (luego YouAI las mueve a «enviados»)
  async function planificar(gestoria, r) {
    if (!r) return;
    const fuera = (o) => { if (permitida(o.codigo)) return false; const k = `${o.nif}|${o.desde || o.id}`; if (!avisadas.has(k)) { avisadas.add(k); estadoPanel(gestoria, o.nif, "exportar", "error", "El robot todavía no tiene permiso para esta empresa (solo hace la 999 mientras probamos). Pasadla como siempre."); } return true; };
    r = { ...r, ordenes: r.ordenes.filter((o) => !fuera(o)), importar: r.importar.filter((i) => !fuera(i)) };
    // Lo que lleva más de 2 h sin acabar se suelta (el panel ya lo enseña como parado)
    for (const [k, v] of enCurso) if (Date.now() - v.desde > 2 * 3600e3) enCurso.delete(k);
    // 2) Importar lo que el panel ha dejado listo
    const sueltos = fs.readdirSync(r.dImp).filter((x) => /\.(xlsx|xml)$/i.test(x));
    for (const i of r.importar) {
      const fich = sueltos.filter((x) => x.replace(/\.(xml|xlsx)$/i, "").split(" - ").pop() === i.id);
      if (!fich.length || enCurso.has("imp:" + i.id)) continue;
      nifDeExp[i.id] = i.nif;
      poner("imp:" + i.id, tareaImportar(i, fich, r.dImp), { tipo: "importar", gestoria, nif: i.nif, codigo: i.codigo, nombre: i.nombre, expId: i.id, ficheros: fich, dImp: r.dImp });
    }
    // 3) Confirmar lo importado (volver a exportar)
    for (const c of porConfirmar.splice(0)) {
      const e = r.ordenes.find((o) => o.codigo === c.codigo) || { codigo: c.codigo, nombre: c.nombre };
      const nif = nifDeExp[c.id] || e.nif || null;
      if (ocupadoCon((v) => v.tipo === "exportar" && v.codigo === c.codigo && Date.now() - v.desde < 3600e3 && !terminadas.has([...enCurso].find(([, x]) => x === v)?.[0]))) { porConfirmar.push(c); continue; } // espera a la otra exportación
      const t = tareaExportar(gestoria, e, "Comprobar en Aplifisa lo que se acaba de meter");
      poner("conf:" + c.id, { ...t, regla: `Aplifisa · comprobar ${e.nombre}` }, { tipo: "exportar", gestoria, nif, codigo: c.codigo, nombre: e.nombre || c.nombre, archivo: t.archivo });
    }
    // 4) Lo que pide Marthina (con el mismo candado: solo empresas permitidas; los listados de contactos, solo con TODAS)
    const dMar = path.join(os.homedir(), "Documents", "YouAI Aplifisa", "marthina");
    for (const t of await tareasMarthina(gestoria).catch(() => [])) {
      if (t.tipo === "contactos") {
        if (!permitida("__TODAS__") || enCurso.has("ctc:" + t.programa)) continue;
        poner("ctc:" + t.programa, tareaContactos(t.programa, dMar), { tipo: "contactos", gestoria });
        continue;
      }
      if (!t.codigo || !permitida(t.codigo) || ocupadoCon((v) => v.nif === t.nif)) continue;
      if (t.tipo === "diario") {
        const tt = tareaExportar(gestoria, t, "Marthina: ponerla al día", t.anio);
        poner(`mdi:${t.nif}|${new Date().toISOString().slice(0, 10)}`, tt, { tipo: "exportar", gestoria, nif: t.nif, codigo: t.codigo, nombre: t.nombre, anio: t.anio, archivo: tt.archivo });
      } else poner(`mlb:${t.nif}|${new Date().toISOString().slice(0, 10)}`, tareaLibrosFiscal(t, dMar), { tipo: "libros", gestoria, nif: t.nif, codigo: t.codigo, nombre: t.nombre });
    }
    // 1) Órdenes nuevas (▶️): exportar, salvo que esa empresa ya tenga algo en marcha
    for (const o of r.ordenes) {
      const clave = `exp:${o.nif}|${o.desde}`;
      if (!o.codigo || enCurso.has(clave) || ocupadoCon((v) => v.nif === o.nif)) continue;
      const t = tareaExportar(gestoria, o, `Orden del panel (${new Date(o.desde).toLocaleString("es-ES")})`, o.anio);
      poner(clave, t, { tipo: "exportar", gestoria, nif: o.nif, codigo: o.codigo, nombre: o.nombre, anio: o.anio, archivo: t.archivo });
    }
  }
  // Cuando el operador apunta cómo va una tarea, se cuenta en el panel y se comprueba que hizo lo que tocaba
  function anotado(e) {
    if (!e?.id || !String(e.id).startsWith("apl-")) return;
    const [clave, v] = [...enCurso.entries()].find(([, x]) => x.id === e.id) || [];
    if (!v) return;
    const texto = e.estado === "duda" ? e.pregunta || e.resumen : e.resumen || "";
    if (e.estado === "trabajando") return estadoPanel(v.gestoria, v.nif, v.tipo, "trabajando", v.tipo === "importar" ? "Metiendo las facturas en Aplifisa" : "Exportando de Aplifisa");
    if (!["hecho", "duda", "error"].includes(e.estado)) return;
    if (e.estado !== "duda") terminadas.add(clave);
    if (e.estado === "hecho" && v.tipo === "importar") {
      // Si dice que ha terminado pero el fichero sigue sin mover, no se da por bueno
      const sigue = (v.ficheros || []).filter((f) => fs.existsSync(path.join(v.dImp, f)));
      if (sigue.length) { estadoPanel(v.gestoria, v.nif, "importar", "error", `Dice que ha terminado pero el fichero sigue sin importar. ${texto}`); enCurso.delete(clave); return; }
      resumenes[v.expId] = texto;
    }
    if (e.estado === "hecho" && v.tipo === "exportar" && v.archivo) {
      const dExp = path.join(os.homedir(), "Documents", "YouAI Aplifisa", "exportaciones");
      const hay = fs.existsSync(path.join(dExp, v.archivo)) || fs.readdirSync(path.join(dExp, "enviados")).some((x) => x.endsWith(v.archivo));
      if (!hay) { estadoPanel(v.gestoria, v.nif, "exportar", "error", `No encuentro la exportación «${v.archivo}». ${texto}`); enCurso.delete(clave); return; }
    }
    estadoPanel(v.gestoria, v.nif, v.tipo, e.estado, texto);
    if (e.estado !== "duda") setTimeout(() => enCurso.delete(clave), e.estado === "hecho" && v.tipo === "exportar" ? 5 * 60e3 : 0); // da tiempo a que el panel lea la exportación
    if (e.estado === "hecho") setTimeout(rapido, 3000);
  }
  // Cada minuto: subir/bajar ficheros de Aplifisa y poner las tareas que toquen (barato: sin IA)
  let gestorias = [], ocupadoApl = false;
  async function rapido() {
    if (ocupadoApl || (!encolar && !guion)) return;
    ocupadoApl = true;
    try {
      if (!gestorias.length) {
        const tk = await tokenApp().catch(() => null); if (!tk) return;
        const r = await fetch(API + "/minipc", { headers: { Authorization: "Bearer " + tk } }).catch(() => null);
        if (r?.ok) gestorias = (await r.json()).gestorias || [];
      }
      for (const g of gestorias) { try { await planificar(g, await aplifisa(g)); } catch (e) { log.warn?.("🤖 aplifisa:", e.message); } }
    } finally { ocupadoApl = false; }
  }
  setTimeout(rapido, 20 * 1000);
  setInterval(rapido, 60 * 1000);
  setInterval(() => { gestorias = []; }, 30 * 60 * 1000);

  setTimeout(vuelta, 60 * 1000);
  setInterval(vuelta, 10 * 60 * 1000);
  return { anotado };
}

module.exports = { iniciar };
