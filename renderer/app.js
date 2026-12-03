// ═══════════════════════════════════════════════════════════════════════════
// DropRAG Desktop — chat del agente
// Bucle: envía la conversación a agenteNavegadorPaso (entorno "escritorio"),
// ejecuta en el ordenador las acciones que devuelve y repite hasta terminar.
// ═══════════════════════════════════════════════════════════════════════════
const $ = (id) => document.getElementById(id);
const api = window.droprag;
let CFG = null;

// ── SESIÓN (Firebase Auth por REST, guardada cifrada por el proceso principal) ──
async function entrar(email, password) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${CFG.firebaseApiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d?.error?.message === "INVALID_LOGIN_CREDENTIALS" ? "Email o contraseña incorrectos" : (d?.error?.message || "No se pudo entrar"));
  await api.sesionGuardar({ idToken: d.idToken, refreshToken: d.refreshToken, caduca: Date.now() + Number(d.expiresIn) * 1000, email });
}

async function tokenValido() {
  const s = await api.sesionLeer();
  if (!s) throw new Error("Sesión cerrada");
  if (Date.now() < s.caduca - 60000) return s.idToken;
  const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${CFG.firebaseApiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(s.refreshToken)}`,
  });
  const d = await r.json();
  if (!r.ok) {
    await api.sesionBorrar();
    mostrarVista();
    throw new Error("La sesión ha caducado: vuelve a entrar");
  }
  await api.sesionGuardar({ ...s, idToken: d.id_token, refreshToken: d.refresh_token, caduca: Date.now() + Number(d.expires_in) * 1000 });
  return d.id_token;
}

// ── INTERFAZ ────────────────────────────────────────────────────────────────
function escapar(t) { return String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function enLinea(t) {
  return escapar(t)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}
function markdown(texto) {
  const lineas = String(texto).split("\n");
  let html = "", lista = null, parrafo = [];
  const cerrarParrafo = () => { if (parrafo.length) { html += `<p>${parrafo.map(enLinea).join("<br>")}</p>`; parrafo = []; } };
  const cerrarLista = () => { if (lista) { html += `</${lista}>`; lista = null; } };
  for (const l of lineas) {
    const ul = l.match(/^\s*[-*•]\s+(.*)/), ol = l.match(/^\s*\d+[.)]\s+(.*)/);
    if (ul || ol) {
      cerrarParrafo();
      const tipo = ul ? "ul" : "ol";
      if (lista !== tipo) { cerrarLista(); html += `<${tipo}>`; lista = tipo; }
      html += `<li>${enLinea((ul || ol)[1])}</li>`;
    } else if (!l.trim()) { cerrarParrafo(); cerrarLista(); }
    else { cerrarLista(); parrafo.push(l.replace(/^#+\s*/, "")); }
  }
  cerrarParrafo(); cerrarLista();
  return html;
}

let indicador = null;
function alFinal() {
  if (indicador) $("log").appendChild(indicador);
  $("log").scrollTop = $("log").scrollHeight;
}
function mostrarIndicador(texto = "Trabajando…") {
  if (!indicador) {
    indicador = document.createElement("div");
    indicador.className = "trabajando";
    indicador.innerHTML = '<span class="puntos"><i></i><i></i><i></i></span><span class="txt"></span>';
  }
  indicador.querySelector(".txt").textContent = texto;
  alFinal();
}
function quitarIndicador() { indicador?.remove(); indicador = null; }

function pintarMensaje(texto, clase, imagenes = []) {
  $("bienvenida")?.remove();
  const div = document.createElement("div");
  div.className = `msg ${clase}`;
  if (clase.includes("usuario")) {
    if (imagenes.length) {
      const fila = document.createElement("div");
      fila.className = "imagenes";
      for (const src of imagenes) { const img = document.createElement("img"); img.src = src; fila.appendChild(img); }
      div.appendChild(fila);
    }
    div.appendChild(document.createTextNode(texto));
  }
  else div.innerHTML = markdown(texto);
  $("log").appendChild(div);
  alFinal();
  return div;
}

let grupoPasos = null;
function pintarPaso(texto) {
  if (!grupoPasos) {
    grupoPasos = document.createElement("details");
    grupoPasos.className = "pasos";
    grupoPasos.innerHTML = '<summary><span class="etiqueta"></span><span class="chevron">›</span></summary><ul></ul>';
    $("log").appendChild(grupoPasos);
  }
  const li = document.createElement("li");
  li.textContent = texto;
  grupoPasos.querySelector("ul").appendChild(li);
  const n = grupoPasos.querySelectorAll("li").length;
  grupoPasos.querySelector(".etiqueta").textContent = `${n} ${n === 1 ? "acción" : "acciones"} en tu ordenador`;
  if (indicador) indicador.querySelector(".txt").textContent = texto;
  alFinal();
}
function cerrarGrupoPasos() { grupoPasos = null; }

function preguntar(texto, esConfirmacion) {
  return new Promise((resolver) => {
    $("pregunta").hidden = false;
    $("preguntaTexto").textContent = texto;
    $("preguntaInput").value = "";
    $("preguntaSi").hidden = !esConfirmacion;
    $("preguntaNo").hidden = !esConfirmacion;
    const fin = (respuesta) => {
      $("pregunta").hidden = true;
      $("preguntaSi").onclick = $("preguntaNo").onclick = $("preguntaResponder").onclick = null;
      resolver(respuesta);
    };
    const extra = () => ($("preguntaInput").value.trim() ? ` Comentario del usuario: ${$("preguntaInput").value.trim()}` : "");
    $("preguntaSi").onclick = () => fin(`sí.${extra()}`);
    $("preguntaNo").onclick = () => fin(`no.${extra()}`);
    $("preguntaResponder").onclick = () => fin(esConfirmacion ? `Respuesta del usuario: ${$("preguntaInput").value.trim() || "(sin texto)"}` : ($("preguntaInput").value.trim() || "(sin respuesta)"));
  });
}

// ── GUARDARRAÍLES: confirmación de acciones de riesgo ───────────────────────
let aprobacionPrevia = false; // el usuario acaba de decir "sí" a confirmar_con_usuario: cubre la siguiente acción
let siATodo = false;          // "Sí a todo" en la tarea actual (nunca aplica a lo BLOQUEADO)
function confirmarAccion(detalle) {
  return new Promise((resolver) => {
    $("pregunta").hidden = false;
    $("preguntaTexto").textContent = `⚠️ El agente quiere: ${detalle}\n¿Lo permites?`;
    $("preguntaInput").hidden = true;
    $("preguntaResponder").textContent = "Sí a todo en esta tarea";
    $("preguntaSi").hidden = $("preguntaNo").hidden = false;
    const fin = (v) => {
      $("pregunta").hidden = true;
      $("preguntaInput").hidden = false;
      $("preguntaResponder").textContent = "Responder";
      $("preguntaSi").onclick = $("preguntaNo").onclick = $("preguntaResponder").onclick = null;
      resolver(v);
    };
    $("preguntaSi").onclick = () => fin(true);
    $("preguntaNo").onclick = () => fin(false);
    $("preguntaResponder").onclick = () => { siATodo = true; fin(true); };
  });
}

// Las lecturas ("Leyendo la ventana") no se apuntan en la lista: solo se ven en el indicador
const RUIDO = /^(Leyendo la ventana|Mirando las ventanas abiertas|Leyendo la página|Leyendo la pestaña)/i;
function pasoVisible(p) { RUIDO.test(p) ? mostrarIndicador(p) : pintarPaso(p); }
let ultimaImagen = null; // captura de ver_pantalla que hay que enseñar al modelo

async function ejecutarHerramienta(nombre, a) {
  if (nombre === "confirmar_con_usuario") {
    if (siATodo) return "sí (el usuario ya dio permiso para toda la tarea)";
    pintarPaso("Pidiendo confirmación");
    const r = await preguntar(a.pregunta, true);
    aprobacionPrevia = /^sí/i.test(r);
    return r;
  }
  if (nombre === "preguntar_usuario") {
    pintarPaso("Preguntando un dato");
    return preguntar(a.pregunta, false);
  }
  if (nombre === "esperar") {
    const s = Math.min(Math.max(Number(a.segundos) || 1, 0.5), 10);
    pintarPaso(`Esperando ${s} s`);
    await new Promise((ok) => setTimeout(ok, s * 1000));
    return `Esperados ${s} segundos.`;
  }
  let r = await api.accion(nombre, a, { confirmado: siATodo });
  (r.pasos || []).forEach(pasoVisible);
  ultimaImagen = r.imagen || null;
  // Si macOS ha denegado el permiso de verdad, se ofrece el botón para activarlo
  if (CFG.plataforma === "darwin" && /Accesibilidad/.test(String(r.salida || ""))) {
    const p = await api.permisos(false);
    if (!p.accesibilidad) avisoAccesibilidad(p.app);
  }
  if (r.confirmar) {
    let ok = aprobacionPrevia;
    aprobacionPrevia = false;
    if (!ok) ok = await confirmarAccion(r.confirmar);
    if (!ok) return "El usuario NO ha permitido esta acción. No la repitas; pregunta qué prefiere o continúa con otra cosa.";
    r = await api.accion(nombre, a, { confirmado: true });
    (r.pasos || []).forEach(pasoVisible);
    ultimaImagen = r.imagen || null;
  } else if (nombre !== "leer_ventana" && nombre !== "listar_ventanas") {
    aprobacionPrevia = false;
  }
  return r.salida;
}

// ── BUCLE DEL AGENTE ────────────────────────────────────────────────────────
let historial = [];
let parado = false;
let acciones = 0;
let proximoAviso = 30;
let ultimoLoteSalida = new Set();

// 💶 Cada paso reenvía el historial: solo la ÚLTIMA lectura de ventana va completa
function compactarHistorial() {
  const lecturas = historial.filter((i) => i.type === "function_call_output" && /^Ventana: «/.test(String(i.output)));
  lecturas.slice(0, -1).forEach((i) => {
    if (!String(i.output).includes("(lectura antigua omitida")) {
      i.output = String(i.output).split("\n")[0] + "\n(lectura antigua omitida; vuelve a leer la ventana si la necesitas)";
    }
  });
  historial = historial.filter((i) => i.type !== "reasoning" || ultimoLoteSalida.has(i));
  // 💶 Las imágenes solo viajan con el último mensaje del usuario; las anteriores quedan como nota
  const delUsuario = historial.filter((i) => i.role === "user" && Array.isArray(i.content));
  delUsuario.slice(0, -1).forEach((m) => {
    const n = m.content.filter((c) => c.type === "input_image").length;
    if (!n) return;
    const texto = m.content.filter((c) => c.type === "input_text").map((c) => c.text).join("\n");
    m.content = `${texto}\n[El usuario adjuntó ${n} ${n === 1 ? "imagen" : "imágenes"} en este mensaje; ya las viste antes.]`;
  });
}

// ── IMÁGENES ADJUNTAS (capturas para que el agente entienda qué se quiere) ──
const MAX_IMAGENES = 5;
let adjuntos = []; // data URLs JPEG ya reducidas

function reducirImagen(fichero) {
  return new Promise((ok, ko) => {
    const lector = new FileReader();
    lector.onerror = () => ko(new Error("No se pudo leer la imagen"));
    lector.onload = () => {
      const img = new Image();
      img.onerror = () => ko(new Error("Formato de imagen no válido"));
      img.onload = () => {
        const max = 1600;
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        ok(c.toDataURL("image/jpeg", 0.85));
      };
      img.src = lector.result;
    };
    lector.readAsDataURL(fichero);
  });
}

async function anadirImagenes(ficheros) {
  for (const f of ficheros) {
    if (!f.type.startsWith("image/")) continue;
    if (adjuntos.length >= MAX_IMAGENES) { pintarMensaje(`Puedes adjuntar hasta ${MAX_IMAGENES} imágenes por mensaje.`, "agente"); break; }
    try { adjuntos.push(await reducirImagen(f)); } catch (e) { pintarMensaje(e.message, "agente error"); }
  }
  pintarAdjuntos();
}

function pintarAdjuntos() {
  const caja = $("adjuntos");
  caja.innerHTML = "";
  adjuntos.forEach((src, i) => {
    const m = document.createElement("div");
    m.className = "miniatura";
    m.innerHTML = '<img alt=""><button type="button" title="Quitar">×</button>';
    m.querySelector("img").src = src;
    m.querySelector("button").onclick = () => { adjuntos.splice(i, 1); pintarAdjuntos(); };
    caja.appendChild(m);
  });
  caja.hidden = adjuntos.length === 0;
}

$("adjuntar").onclick = () => $("ficheroImagen").click();
$("ficheroImagen").onchange = async (e) => { await anadirImagenes([...e.target.files]); e.target.value = ""; };
$("entrada").addEventListener("paste", (e) => {
  const imgs = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
  if (imgs.length) { e.preventDefault(); anadirImagenes(imgs); }
});
["dragenter", "dragover"].forEach((t) => document.addEventListener(t, (e) => { e.preventDefault(); if (!$("chat").hidden) $("composer").classList.add("arrastrando"); }));
["dragleave", "drop"].forEach((t) => document.addEventListener(t, (e) => { e.preventDefault(); if (t === "drop" || !e.relatedTarget) $("composer").classList.remove("arrastrando"); }));
document.addEventListener("drop", (e) => { if (!$("chat").hidden) anadirImagenes([...(e.dataTransfer?.files || [])]); });

async function hacerTarea(tarea, imagenes = []) {
  parado = false;
  acciones = 0;
  proximoAviso = 30;
  siATodo = false;
  aprobacionPrevia = false;
  $("enviar").hidden = true;
  $("parar").hidden = false;
  pintarMensaje(tarea, "usuario", imagenes);
  historial.push({
    role: "user",
    content: imagenes.length
      ? [{ type: "input_text", text: tarea || "Mira las imágenes adjuntas." }, ...imagenes.map((u) => ({ type: "input_image", image_url: u }))]
      : tarea,
  });
  mostrarIndicador("Pensando…");
  try {
    for (let paso = 0; paso < CFG.maxPasos; paso++) {
      if (parado) { pintarMensaje("Tarea parada.", "agente"); break; }
      compactarHistorial();
      const r = await fetch(CFG.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${await tokenValido()}` },
        body: JSON.stringify({ input: historial, tarea, modoTexto: true, entorno: "escritorio", sistema: CFG.plataforma === "darwin" ? "mac" : "windows", navegador: chromeConectado }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
      historial.push(...(d.output || []));
      ultimoLoteSalida = new Set(d.output || []);

      for (const it of d.output || []) {
        if (it.type !== "function_call" || !["buscar_web", "leer_url"].includes(it.name)) continue;
        let a = {}; try { a = JSON.parse(it.arguments || "{}"); } catch {}
        pintarPaso(it.name === "buscar_web" ? `Buscando: ${a.consulta || ""}` : `Leyendo ${String(a.url || "").replace(/^https?:\/\//, "").slice(0, 60)}`);
        acciones++;
      }
      if (acciones >= proximoAviso) {
        proximoAviso += 30;
        const sigue = await preguntar(`Llevo ${acciones} acciones con esta tarea. ¿Sigo?`, true);
        if (!/^sí/i.test(sigue)) { parado = true; quitarIndicador(); cerrarGrupoPasos(); pintarMensaje("Vale, paro aquí. Si quieres que siga, dímelo.", "agente"); break; }
      }
      if (d.seguir) continue;
      if (!d.llamadas || d.llamadas.length === 0) {
        quitarIndicador();
        cerrarGrupoPasos();
        pintarMensaje(d.texto || "(sin respuesta)", "agente");
        if (acciones > 0) ofrecerGuardar();
        return;
      }
      if (d.texto) { cerrarGrupoPasos(); pintarMensaje(d.texto, "agente"); }
      for (const ll of d.llamadas) {
        if (parado) break;
        let args = {};
        try { args = JSON.parse(ll.arguments || "{}"); } catch {}
        let salida;
        acciones++;
        try { salida = await ejecutarHerramienta(ll.name, args); }
        catch (e) { salida = `Error: ${e?.message || e}`; pintarPaso(`⚠️ ${salida}`); }
        historial.push({ type: "function_call_output", call_id: ll.call_id, output: String(salida).slice(0, 20000) });
        // ver_pantalla: la captura se enseña al modelo como imagen justo después
        if (ultimaImagen) {
          historial.push({
            role: "user",
            content: [
              { type: "input_text", text: "(Captura de la ventana de trabajo que has pedido con ver_pantalla; no es un mensaje nuevo del usuario.)" },
              { type: "input_image", image_url: ultimaImagen },
            ],
          });
          ultimaImagen = null;
        }
      }
      // Si se paró a mitad, se cierran las llamadas sin respuesta para que el historial siga siendo válido
      if (parado) {
        const hechas = new Set(historial.filter((i) => i.type === "function_call_output").map((i) => i.call_id));
        for (const ll of d.llamadas) if (!hechas.has(ll.call_id)) historial.push({ type: "function_call_output", call_id: ll.call_id, output: "Tarea parada por el usuario." });
      }
    }
    if (!parado) pintarMensaje(`He llegado al máximo de ${CFG.maxPasos} pasos. Dime "sigue" si quieres que continúe.`, "agente");
  } catch (e) {
    pintarMensaje(`Error: ${e.message}`, "agente error");
  } finally {
    quitarIndicador();
    cerrarGrupoPasos();
    api.finTarea().catch(() => {});
    $("enviar").hidden = false;
    $("parar").hidden = true;
    $("entrada").focus();
  }
}

// ── PERMISO DE ACCESIBILIDAD (Mac): botón que abre directamente los Ajustes ──
function avisoAccesibilidad(nombreApp = "DropRAG Desktop") {
  if (document.querySelector(".aviso-permiso")) return;
  const div = pintarMensaje(
    `**Falta un permiso para que pueda usar tus programas.**\n` +
    `1. Pulsa el botón de abajo: se abre *Ajustes del Sistema › Privacidad y seguridad › Accesibilidad*.\n` +
    `2. Activa el interruptor de **${nombreApp}** (si no aparece, pulsa **+** y elígelo en Aplicaciones).\n` +
    `3. Cierra y vuelve a abrir esta app.`,
    "agente"
  );
  div.classList.add("aviso-permiso");
  const b = document.createElement("button");
  b.className = "principal boton-permiso";
  b.textContent = "Abrir Ajustes de Accesibilidad";
  b.onclick = () => api.abrirAccesibilidad();
  div.appendChild(b);
}

// ── CHROME (extensión DropRAG Agente conectada a la app) ────────────────────
let chromeConectado = false;
function pintarChrome(v) {
  chromeConectado = !!v;
  $("estadoChrome").classList.toggle("on", chromeConectado);
  $("estadoChrome").querySelector(".txt").textContent = chromeConectado ? "Chrome conectado" : "Chrome sin conectar";
  $("estadoChrome").title = chromeConectado
    ? "El agente puede trabajar en tus webs con la extensión DropRAG Agente."
    : "Abre Chrome con la extensión DropRAG Agente y tu cuenta iniciada para que el agente trabaje también en webs.";
}
api.alCambiarNavegador(pintarChrome);
api.navegadorEstado().then(pintarChrome).catch(() => {});

// ── TAREAS GUARDADAS (memoria del agente) ───────────────────────────────────
let tareas = [];
let editandoId = null;

async function apiTareas(op, datos = {}) {
  const url = CFG.endpoint.replace(/agenteNavegadorPaso$/, "agenteTareas");
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await tokenValido()}` },
    body: JSON.stringify({ op, ...datos }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
  return d;
}

async function cargarTareas() {
  try { tareas = (await apiTareas("listar")).tareas || []; } catch { tareas = []; }
  pintarTareas();
}

function pintarTareas() {
  const lista = document.querySelector("#log .lista-tareas");
  if (!lista) return;
  if (!tareas.length) return; // se queda el texto de ayuda
  lista.innerHTML = "";
  for (const t of tareas) {
    const fila = document.createElement("div");
    fila.className = "tarea";
    fila.innerHTML = '<span class="ico"><svg viewBox="0 0 24 24"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg></span><div class="info" title="Ver o editar"><b></b><small></small></div><button class="principal lanzar">Hacer</button>';
    fila.querySelector("b").textContent = t.nombre;
    fila.querySelector("small").textContent = String(t.instrucciones || "").replace(/\s+/g, " ").slice(0, 90);
    fila.querySelector(".info").dataset.editar = t.id;
    fila.querySelector(".lanzar").dataset.lanzar = t.id;
    lista.appendChild(fila);
  }
}

function abrirEditor(t) {
  editandoId = t?.id || null;
  $("editorTitulo").textContent = editandoId ? "Editar tarea" : "Guardar como tarea";
  $("tareaNombre").value = t?.nombre || "";
  $("tareaInstrucciones").value = t?.instrucciones || "";
  $("tareaBorrar").hidden = !editandoId;
  $("tareaError").hidden = true;
  $("editorTarea").hidden = false;
  (t?.nombre ? $("tareaInstrucciones") : $("tareaNombre")).focus();
}
function cerrarEditor() { $("editorTarea").hidden = true; editandoId = null; }

function ofrecerGuardar() {
  const b = document.createElement("button");
  b.className = "guardar-tarea";
  b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg><span>Guardar como tarea</span>';
  b.onclick = async () => {
    b.disabled = true;
    b.querySelector("span").textContent = "Preparando la tarea…";
    try {
      const t = await apiTareas("desdeConversacion", { input: historial });
      abrirEditor(t);
      b.remove();
    } catch (e) {
      b.disabled = false;
      b.querySelector("span").textContent = "Guardar como tarea";
      pintarMensaje(`No he podido preparar la tarea: ${e.message}`, "agente error");
    }
  };
  $("log").appendChild(b);
  alFinal();
}

$("tareaGuardar").onclick = async () => {
  const nombre = $("tareaNombre").value.trim();
  const instrucciones = $("tareaInstrucciones").value.trim();
  if (!nombre || !instrucciones) { $("tareaError").textContent = "Pon un nombre y las instrucciones."; $("tareaError").hidden = false; return; }
  $("tareaGuardar").disabled = true;
  try {
    await apiTareas("guardar", { id: editandoId || undefined, nombre, instrucciones });
    const nueva = !editandoId;
    cerrarEditor();
    await cargarTareas();
    if (!document.querySelector("#log .lista-tareas")) {
      pintarMensaje(`✓ ${nueva ? "Tarea guardada" : "Tarea actualizada"}: **${nombre}**. La próxima vez basta con pedírmela por su nombre.`, "agente");
    }
  } catch (e) {
    $("tareaError").textContent = e.message;
    $("tareaError").hidden = false;
  } finally {
    $("tareaGuardar").disabled = false;
  }
};
$("tareaCancelar").onclick = cerrarEditor;
$("tareaBorrar").onclick = async () => {
  if (!editandoId || !confirm("¿Borrar esta tarea guardada? No se puede deshacer.")) return;
  try { await apiTareas("borrar", { id: editandoId }); cerrarEditor(); await cargarTareas(); }
  catch (e) { $("tareaError").textContent = e.message; $("tareaError").hidden = false; }
};

// Clics en la portada: lanzar, editar o crear tareas
$("log").addEventListener("click", (e) => {
  const lanzar = e.target.closest("[data-lanzar]");
  if (lanzar) {
    const t = tareas.find((x) => x.id === lanzar.dataset.lanzar);
    if (!t) return;
    apiTareas("usada", { id: t.id }).catch(() => {});
    // Se deja en la caja para que el usuario añada el dato del día (mes, carpeta…) y pulse Enter
    $("entrada").value = `Haz mi tarea guardada «${t.nombre}». `;
    $("entrada").dispatchEvent(new Event("input"));
    $("entrada").focus();
    $("entrada").setSelectionRange($("entrada").value.length, $("entrada").value.length);
    return;
  }
  const editar = e.target.closest("[data-editar]");
  if (editar) { abrirEditor(tareas.find((x) => x.id === editar.dataset.editar)); return; }
  if (e.target.closest("[data-crear-tarea]")) abrirEditor(null);
});

// ── ARRANQUE ────────────────────────────────────────────────────────────────
async function mostrarVista() {
  const s = await api.sesionLeer();
  $("login").hidden = !!s;
  $("chat").hidden = !s;
  $("salir").hidden = !s;
  $("nueva").hidden = !s;
  if (s) cargarTareas();
}

$("formLogin").onsubmit = async (e) => {
  e.preventDefault();
  $("errorLogin").hidden = true;
  $("entrar").disabled = true;
  try {
    await entrar($("email").value.trim(), $("password").value);
    $("password").value = "";
    await mostrarVista();
  } catch (err) {
    $("errorLogin").textContent = err.message;
    $("errorLogin").hidden = false;
  } finally {
    $("entrar").disabled = false;
  }
};
// Continuar con Google: se entra en droprag.ai con el navegador y la app recibe la sesión
$("google").onclick = async () => {
  $("errorLogin").hidden = true;
  $("google").disabled = true;
  $("esperandoNavegador").hidden = false;
  try {
    const r = await api.loginNavegador();
    if (r?.ok) { await mostrarVista(); return; }
    if (!r?.cancelado) {
      $("errorLogin").textContent = r?.error || "No se pudo entrar";
      $("errorLogin").hidden = false;
    }
  } finally {
    $("google").disabled = false;
    $("esperandoNavegador").hidden = true;
  }
};
$("cancelarNavegador").onclick = () => api.loginCancelar();

$("salir").onclick =async () => { await api.sesionBorrar(); historial = []; await mostrarVista(); };
function ponerBienvenida() {
  $("log").innerHTML = "";
  $("log").appendChild($("tplBienvenida").content.cloneNode(true));
}
$("nueva").onclick = () => {
  if (!$("parar").hidden) return;
  historial = [];
  ponerBienvenida();
  pintarTareas();
  $("entrada").focus();
};
// Las tarjetas de sugerencias rellenan la caja de texto (el usuario la revisa y envía)
$("log").addEventListener("click", (e) => {
  const b = e.target.closest("[data-sugerencia]");
  if (!b) return;
  $("entrada").value = b.dataset.sugerencia;
  $("entrada").dispatchEvent(new Event("input"));
  $("entrada").focus();
});
$("parar").onclick = () => { parado = true; };
$("enviar").onclick = () => {
  const t = $("entrada").value.trim();
  if (!t && !adjuntos.length) return;
  const imagenes = adjuntos;
  adjuntos = [];
  pintarAdjuntos();
  $("entrada").value = "";
  $("entrada").style.height = "auto";
  hacerTarea(t, imagenes);
};
$("entrada").addEventListener("input", () => {
  const e = $("entrada"); e.style.height = "auto"; e.style.height = Math.min(e.scrollHeight, 180) + "px";
});
$("entrada").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!$("enviar").hidden) $("enviar").click(); }
});
$("encima").onchange = () => api.encima($("encima").checked);

(async () => {
  CFG = await api.config();
  ponerBienvenida();
  await mostrarVista();
  if (CFG.plataforma === "darwin") {
    const p = await api.permisos(true);
    if (!p.accesibilidad) avisoAccesibilidad(p.app);
  } else if (CFG.plataforma !== "win32") {
    pintarMensaje("Aviso: este ordenador no es Windows ni Mac. El control de programas solo funciona en Windows y Mac.", "agente");
  }
})();
