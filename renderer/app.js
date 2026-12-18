// ═══════════════════════════════════════════════════════════════════════════
// YouAI Operator — chat del agente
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
    if (r.status === 429 || r.status >= 500) throw new Error("No se pudo renovar la sesión. Inténtalo de nuevo en unos segundos.");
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
  try { api.miniPaso?.(String(texto || "").replace(/\*\*/g, "")); } catch {}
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
  grupoPasos.querySelector(".etiqueta").textContent = `Ver lo que he hecho · ${n} ${n === 1 ? "paso" : "pasos"}`;
  if (indicador) indicador.querySelector(".txt").textContent = texto;
  alFinal();
}
function cerrarGrupoPasos() { grupoPasos = null; }

function preguntar(texto, esConfirmacion) {
  return new Promise((resolver) => {
    if (trabajandoMini) salirMini();
    $("pregunta").hidden = false;
    const acceso = !esConfirmacion && /contrase[ñn]a|identificaci[oó]n de usuario|inicia(?:r)? sesi[oó]n|credenciales|password/i.test(texto);
    $("preguntaTexto").textContent = acceso ? "Tarea en pausa. Inicia sesión directamente en el programa. Cuando hayas entrado, pulsa el botón para continuar. No escribas la contraseña aquí." : texto;
    $("preguntaInput").hidden=acceso;
    $("preguntaResponder").textContent=acceso ? "Ya he entrado · continuar" : "Responder";
    $("preguntaInput").value = "";
    $("preguntaSi").hidden = !esConfirmacion;
    $("preguntaNo").hidden = !esConfirmacion;
    const fin = (respuesta) => {
      $("preguntaInput").hidden=false;
      $("preguntaResponder").textContent="Responder";
      $("pregunta").hidden = true;
      $("preguntaSi").onclick = $("preguntaNo").onclick = $("preguntaResponder").onclick = null;
      if (trabajandoMini && !parado) setTimeout(()=>{if(trabajandoMini && !parado) entrarMini();},400);
      resolver(respuesta);
    };
    const extra = () => ($("preguntaInput").value.trim() ? ` Comentario del usuario: ${$("preguntaInput").value.trim()}` : "");
    $("preguntaSi").onclick = () => fin(`sí.${extra()}`);
    $("preguntaNo").onclick = () => fin(`no.${extra()}`);
    $("preguntaResponder").onclick = () => fin(acceso ? (parado ? "Cancelado" : "Ya he iniciado sesión directamente en el programa. Comprueba la ventana de nuevo.") : esConfirmacion ? `Respuesta del usuario: ${$("preguntaInput").value.trim() || "(sin texto)"}` : ($("preguntaInput").value.trim() || "(sin respuesta)"));
  });
}

// ── GUARDARRAÍLES: confirmación de acciones de riesgo ───────────────────────
let aprobacionPrevia = false; // el usuario acaba de decir "sí" a confirmar_con_usuario: cubre la siguiente acción
let siATodo = false;          // "Sí a todo" en la tarea actual (nunca aplica a lo BLOQUEADO)
function confirmarAccion(detalle) {
  return new Promise((resolver) => {
    if (trabajandoMini) salirMini();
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
      if (trabajandoMini && !parado) setTimeout(()=>{if(trabajandoMini && !parado) entrarMini();},400);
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

// Modo operador (sin nadie delante): las preguntas no bloquean, pasan a "Dudas"
let desatendido = null;
let ultimoResultado = { estado: "hecho" };
class Duda extends Error { constructor(p) { super(p); this.pregunta = String(p || "¿Cómo sigo?"); } }

// ⚡ REPETIR LO APRENDIDO: como una persona que ya sabe el camino. Se graba lo que funcionó en cada tarea
// y, la próxima vez, se repite de corrido sin preguntarle a la IA en cada clic (solo al principio y al final).
const PIXEL_VACIO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
let grabacion = [];
let avisoAdminMostrado = false;
function avisoAdmin(programa) {
  if (avisoAdminMostrado) return;
  avisoAdminMostrado = true;
  pintarMensaje(`Windows ha denegado el acceso a **${programa}**. Comprueba que YouAI y el programa se ejecutan en la misma sesión y con los mismos permisos. Si usas unidades de red, comprueba que estén disponibles en esa sesión.`, "agente");
}
// ✍️ Lo que escribes MIENTRAS trabaja: se le pasa en el siguiente paso, sin pararle (como decírselo a un compañero)
let mensajesEnMarcha = [];
const tareaEnMarcha = () => $("enviar").hidden && !$("parar").hidden;
const sinPreguntar = () => { try { return localStorage.getItem("youai_sinPreguntar") === "1"; } catch { return false; } };
// ✅ TAREAS PROBADAS: si una tarea ya salió bien una vez, la siguiente vez (repetida o programada) no pregunta
// para enviar/registrar/guardar. Borrar, firmar, publicar o cerrar ventanas SIEMPRE se pregunta; pagos y contraseñas siguen bloqueados.
const SIEMPRE_PREGUNTA = /borra|firma|publica|cerrar la ventana|elimina/i;
const probadas = () => { try { return new Set(JSON.parse(localStorage.getItem("youai_probadas") || "[]")); } catch { return new Set(); } };
function marcarProbada(nombre) {
  const n = String(nombre || "").trim(); if (!n) return;
  const s = probadas(); s.add(n);
  try { localStorage.setItem("youai_probadas", JSON.stringify([...s].slice(-200))); } catch {}
}
let tareaProbada = false; // la tarea en marcha ya funcionó antes
const permisoAutomatico = (motivo) => !SIEMPRE_PREGUNTA.test(String(motivo || "")) && (tareaProbada || sinPreguntar());
// 💶 Coste en directo de la tarea (solo cuentas del equipo: el servidor no lo manda a los clientes)
let costeTarea = { eur: 0, pasos: 0, inicio: Date.now(), visto: false };
const eur = (x) => `${(Number(x) || 0).toLocaleString("es-ES", { minimumFractionDigits: 3, maximumFractionDigits: 3 })} €`;
function pintarCoste(fin = false) {
  let el = document.getElementById("costeVivo");
  if (!el) {
    el = document.createElement("div");
    el.id = "costeVivo";
    el.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:50;background:rgba(124,58,237,.92);color:#fff;font:600 12px system-ui;padding:6px 10px;border-radius:999px;box-shadow:0 4px 12px rgba(0,0,0,.3);pointer-events:none";
    document.body.appendChild(el);
  }
  el.textContent = `💶 ${eur(costeTarea.eur)} · ${costeTarea.pasos} pasos${fin ? " · terminado" : ""}`;
  el.style.opacity = fin ? "0.7" : "1";
}
let enRepeticion = false;
const REPETIBLES = new Set(["abrir_programa", "activar_ventana", "clic", "doble_clic", "escribir", "pulsar_tecla", "clic_posicion", "clic_relativo", "teclear", "rellenar_pantalla", "desplazar", "esperar"]);
function grabar(nombre, a, r) {
  if (!REPETIBLES.has(nombre) || enRepeticion) return;
  const sal = String(r?.salida || "");
  if (r?.confirmar || /^(Error|⛔|BLOQUEADO)|No existe|no está visible|NO ha permitido/.test(sal)) return;
  const p = { h: nombre, a: { ...(a || {}) } };
  delete p.a.__macro;
  const nom = String((r?.pasos || [])[0] || "").match(/«([^»]+)»/)?.[1];
  if (["clic", "doble_clic", "escribir"].includes(nombre) && nom) p.n = nom;
  if (nombre === "clic_posicion" && r?.marcaTexto) p.n = r.marcaTexto;
  if (nombre === "activar_ventana") p.n = sal.match(/«([^»]+)»/)?.[1] || "";
  if (nombre === "rellenar_pantalla" && Array.isArray(r?.textosMarcas)) p.t = r.textosMarcas;
  grabacion.push(p);
  if (grabacion.length > 120) grabacion.shift();
}
const datosDe = (t) => {
  const r = {};
  for (const l of String(t || "").split(/\n|;/)) { const m = l.match(/^\s*([^:=]{1,40})[:=]\s*(.+?)\s*$/); if (m) r[m[1].trim().toLowerCase()] = m[2]; }
  return r;
};
function sustituir(v, datos, faltan) {
  if (typeof v === "string") return v.replace(/\{\{([^}]+)\}\}/g, (_, k) => { const x = datos[k.trim().toLowerCase()]; if (x == null) { faltan.add(k); return ""; } return x; });
  if (Array.isArray(v)) return v.map((x) => sustituir(x, datos, faltan));
  if (v && typeof v === "object") { const o = {}; for (const k of Object.keys(v)) o[k] = sustituir(v[k], datos, faltan); return o; }
  return v;
}
async function marcasPorTexto() {
  const r = await api.accion("ver_pantalla", {}, {});
  const m = new Map();
  for (const x of String(r.salida || "").matchAll(/^M(\d+) \S+ «([^»]*)»/gm)) m.set(x[2], m.has(x[2]) ? null : Number(x[1]));
  return m;
}
async function repetirAprendido(a) {
  const macro = Array.isArray(a.__macro) ? a.__macro : null;
  if (!macro?.length) return "No tengo guardados los pasos exactos de esa tarea. Hazla tú paso a paso; al terminar, apúntala en terminar_tarea y la próxima vez será repetible.";
  const faltan = new Set();
  const pasos = sustituir(macro, datosDe(a.datos), faltan);
  if (faltan.size) return `Faltan datos para repetirla: ${[...faltan].join(", ")}. Llama otra vez a repetir_aprendido con esos campos en 'datos' («campo: valor»).`;
  pintarPaso(`⚡ Repitiendo «${a.nombre}» de corrido (${pasos.length} pasos)`);
  enRepeticion = true;
  const t0 = Date.now();
  try {
    let imagenMenu;
    for (let i = 0; i < pasos.length; i++) {
      const p = pasos[i];
      const h = p.h;
      let args = JSON.parse(JSON.stringify(p.a || {}));
      const parar = async (motivo) => {
        try { ultimaImagen = (await api.accion(a.__soloMenus ? "captura_pantalla" : "ver_pantalla", { silencioso: true }, {})).imagen || null; } catch {}
        return `⚡ Repetición parada en el paso ${i + 1} de ${pasos.length} (${h}${p.n ? ` «${p.n}»` : ""}): ${motivo}. Hechos ${i} pasos. Mira la captura y sigue tú a mano desde ahí; al terminar, apunta otra vez la tarea en terminar_tarea para mejorarla.`;
      };
      if (parado) return `Parado por el usuario en el paso ${i + 1}.`;
      if (h === "esperar") { await new Promise((ok) => setTimeout(ok, Math.min(Number(args.segundos) || 1, 5) * 1000)); continue; }
      // Lo que cambia de un día a otro (id de ventana, número de elemento) se vuelve a localizar por su nombre
      if (h === "activar_ventana") {
        const L = String((await api.accion("listar_ventanas", {}, {})).salida || "");
        const lin = L.split("\n").map((l) => l.match(/^id=(\d+) · (.*?) · \[/)).filter(Boolean);
        const hit = lin.find((m) => m[2] === p.n) || lin.find((m) => p.n && (m[2].includes(p.n) || p.n.includes(m[2])));
        if (!hit) return await parar(`no encuentro la ventana «${p.n}»`);
        args = { id: Number(hit[1]) };
      }
      let accionFinal = h;
      if (a.__soloMenus) {
        const cap = await api.accion("captura_pantalla", {}, {});
        if (parado || cap.imagen===imagenMenu) return await parar("no se ha confirmado el cambio de menú");
        imagenMenu=cap.imagen;
        if (!cap.imagen || !p.n || h!=="clic_posicion") return await parar("no hay una opción verificable");
        const r = await api.accion("pantalla", {accion:{type:"click",etiquetaExacta:p.n}}, {});
        if (r.confirmar || !["menu","ocr"].includes(r.origen) || /^(Error|⛔|BLOQUEADO)/.test(r.salida || "")) return await parar("no se pudo verificar el menú o necesita permiso");
        (r.pasos||[]).forEach(pasoVisible);
        continue;
      }
      if ((h === "clic" || h === "doble_clic" || h === "escribir") && p.n) {
        const L = String((await api.accion("leer_ventana", { buscar: p.n }, {})).salida || "");
        const refs = [...L.matchAll(/\[(\d+)\][^«\n]*«([^»]*)»/g)];
        const hit = refs.find((x) => x[2] === p.n) || (refs.length === 1 ? refs[0] : null);
        if (hit) args.ref = Number(hit[1]);
        else if (p.f && h !== "escribir") { accionFinal = "clic_relativo"; args = { fx: p.f.fx, fy: p.f.fy, doble: h === "doble_clic" }; }
        else return await parar(`no encuentro «${p.n}» en la ventana`);
      }
      if (h === "clic_posicion" && args.marca) {
        const m = p.n ? (await marcasPorTexto()).get(p.n) : null;
        if (m) args.marca = m;

        else return await parar(`no encuentro «${p.n || "el elemento"}» en la pantalla`);
      }
      if (h === "rellenar_pantalla" && Array.isArray(args.pasos) && args.pasos.some((x) => x?.marca)) {
        const mm = await marcasPorTexto();
        for (let j = 0; j < args.pasos.length; j++) {
          const x = args.pasos[j];
          if (!x?.marca) continue;
          const txt = p.t?.[j];
          const nuevo = txt ? mm.get(txt) : null;
          if (nuevo) x.marca = nuevo;

          else return await parar(`no encuentro «${txt || x.elemento || "un campo"}» en la pantalla`);
        }
      }
      let r = await api.accion(accionFinal, args, { confirmado: false });
      (r.pasos || []).forEach(pasoVisible);
      if (r.confirmar && !SIEMPRE_PREGUNTA.test(r.confirmar)) { pintarPaso(`✔️ Ya lo hiciste así antes: ${r.confirmar}`); r = await api.accion(accionFinal, args, { confirmado: true }); (r.pasos || []).forEach(pasoVisible); }
      if (r.confirmar) return await parar(`este paso necesita permiso (${r.confirmar}): hazlo tú con confirmar_con_usuario`);
      const sal = String(r.salida || "");
      if (/^(Error|⛔|BLOQUEADO)|No existe|no está visible/.test(sal)) return await parar(sal.slice(0, 200));
      enRepeticion = false; grabar(accionFinal, args, { ...r, pasos: r.pasos }); if (p.n) grabacion[grabacion.length - 1].n = p.n; if (p.t) grabacion[grabacion.length - 1].t = p.t; enRepeticion = true;
    }
    try { ultimaImagen = (await api.accion(a.__soloMenus ? "captura_pantalla" : "ver_pantalla", {}, {})).imagen || null; } catch {}
    if (a.__soloMenus) return "Se intentó abrir la ruta de menús. Comprueba en la captura dónde estás. El resto del encargo sigue pendiente.";
    return `⚡ Hecho de corrido: ${pasos.length} pasos en ${Math.round((Date.now() - t0) / 1000)} s. Comprueba en la captura adjunta que el resultado es el correcto con los datos de este encargo; si está bien, terminar_tarea.`;
  } finally {
    enRepeticion = false;
  }
}

async function ejecutarHerramienta(nombre, a) {
  if (nombre === "repetir_aprendido") return repetirAprendido(a);
  if (desatendido && (nombre === "confirmar_con_usuario" || nombre === "preguntar_usuario")) throw new Duda(a.pregunta);
  if (nombre === "confirmar_con_usuario") {
    if (siATodo) return "sí (el usuario ya dio permiso para toda la tarea)";
    if ((sinPreguntar() || tareaProbada) && !/borra|elimina|firma|publica|pag|transfer/i.test(String(a.pregunta || ""))) { pintarPaso("✔️ Sigo sin preguntar (modo sin preguntar)"); return "sí (el usuario trabaja en modo «sin preguntar»: decide tú lo razonable y sigue sin volver a preguntar; solo para borrar, firmar, publicar o pagar se pregunta)"; }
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
  if (/NECESITA_ADMIN/.test(String(r.salida || ""))) avisoAdmin(String(r.salida).match(/«([^»]+)»/)?.[1] || "ese programa");
  // Si macOS ha denegado el permiso de verdad, se ofrece el botón para activarlo
  if (CFG.plataforma === "darwin" && /Accesibilidad/.test(String(r.salida || ""))) {
    const p = await api.permisos(false);
    if (!p.accesibilidad) avisoAccesibilidad(p.app);
  }
  if (r.confirmar) {
    let ok = aprobacionPrevia;
    aprobacionPrevia = false;
    // 🔓 «Sin preguntar»: trabaja solo y se da permiso para enviar/registrar; borrar, firmar, publicar o cerrar ventanas SIEMPRE se pregunta
    if (!ok && permisoAutomatico(r.confirmar)) { ok = true; pintarPaso(`✔️ ${tareaProbada ? "Tarea ya probada" : "Modo sin preguntar"}: ${r.confirmar}`); }
    if (!ok && desatendido) throw new Duda(`Necesito tu permiso para: ${r.confirmar}`);
    if (!ok) ok = await confirmarAccion(r.confirmar);
    if (!ok) return "El usuario NO ha permitido esta acción. No la repitas; pregunta qué prefiere o continúa con otra cosa.";
    r = await api.accion(nombre, a, { confirmado: true });
    (r.pasos || []).forEach(pasoVisible);
    ultimaImagen = r.imagen || null;
    grabar(nombre, a, r);
  } else if (nombre !== "leer_ventana" && nombre !== "listar_ventanas") {
    aprobacionPrevia = false;
  }
  if (!r.confirmar) grabar(nombre, a, r);
  return r.salida;
}

// ── BUCLE DEL AGENTE ────────────────────────────────────────────────────────
let historial = [];
let parado = false;
// 🔲 Mientras trabaja: la app se hace un cuadradito (se ve el programa). Vuelve al terminar o cuando pregunta.
const usarMini = () => { try { return localStorage.getItem("youai_mini") !== "0"; } catch { return true; } };
let trabajandoMini = false;
function entrarMini() { trabajandoMini = true; if (usarMini() && $("pregunta").hidden) api.mini?.(true).catch(() => {}); }
function salirMini(fin = false) { if (fin) trabajandoMini = false; api.mini?.(false).catch(() => {}); }
// 🛑 Botón de pánico: corta también la espera al servidor (antes solo paraba entre pasos)
let controlParo = null;
function pararYa() {
  parado = true;
  try { controlParo?.abort(); } catch {}
  api.parar?.(true).catch(() => {});
  // Si estaba esperando una respuesta o un permiso, se contesta «no» para que no se quede colgado
  if (!$("pregunta").hidden) ($("preguntaNo").hidden ? $("preguntaResponder") : $("preguntaNo")).click();
  if (!$("pregunta").hidden) $("pregunta").hidden = true;
  pintarPaso("■ Parando…");
  // Parada forzosa: si en 3 s no ha terminado sola (algo se ha quedado esperando), se suelta la app igualmente
  setTimeout(() => {
    if ($("parar").hidden) return;
    $("pregunta").hidden = true;
    quitarIndicador(); cerrarGrupoPasos();
    $("enviar").hidden = false; $("parar").hidden = true;
    ordenEnMarcha = false; opOcupado = false;
    api.trabajando?.(false).catch?.(() => {}); api.finTarea?.().catch(() => {});
    salirMini(true);
    pintarMensaje("Tarea parada.", "agente");
  }, 3000);
}
let acciones = 0;
let proximoAviso = 400; // solo un freno de seguridad muy alto: trabaja solo hasta terminar (se puede parar con «Parar»)
let ultimoLoteSalida = new Set();

// 💶 Cada paso reenvía el historial: solo la ÚLTIMA lectura de ventana va completa
function compactarHistorial() {
  const pantallas = historial.filter(i=>i.role==="user" && typeof i.content==="string" && i.content.startsWith("[Pantalla] "));
  for (const p of pantallas.slice(0,-1)) p.content=p.content.split("\n[Controles Windows]")[0];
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

$("adjuntar").onclick = () => { $("masMenu").hidden = true; $("ficheroImagen").click(); };
$("masBtn").onclick = (e) => { e.stopPropagation(); $("masMenu").hidden = !$("masMenu").hidden; };
document.addEventListener("click", (e) => { if (!e.target.closest(".mas-wrap")) $("masMenu").hidden = true; });
$("masMenu").addEventListener("click", (e) => { if (e.target.closest("[data-ensename]")) $("masMenu").hidden = true; });
$("ficheroImagen").onchange = async (e) => { await anadirImagenes([...e.target.files]); e.target.value = ""; };
$("entrada").addEventListener("paste", (e) => {
  const imgs = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
  if (imgs.length) { e.preventDefault(); anadirImagenes(imgs); }
});
["dragenter", "dragover"].forEach((t) => document.addEventListener(t, (e) => { e.preventDefault(); if (!$("chat").hidden) $("composer").classList.add("arrastrando"); }));
["dragleave", "drop"].forEach((t) => document.addEventListener(t, (e) => { e.preventDefault(); if (t === "drop" || !e.relatedTarget) $("composer").classList.remove("arrastrando"); }));
document.addEventListener("drop", (e) => { if (!$("chat").hidden) anadirImagenes([...(e.dataTransfer?.files || [])]); });

async function hacerTarea(tarea, imagenes = [], opc = {}) {
  desatendido = opc.desatendido ? opc : null;
  avisoAdminMostrado = false;
  let fotoAnterior = null;
  const tareaId = `${convId || "t"}-${Date.now().toString(36)}`; // cada encargo cuenta una vez como "tarea hecha"
  grabacion = [];
  costeTarea = { eur: 0, pasos: 0, inicio: Date.now(), visto: false };
  const phAntes = $("entrada").placeholder;
  $("entrada").placeholder = "Mientras trabaja, escríbele más cosas: se las paso sin pararle…";
  setTimeout(() => {}, 0);
  window.__phAntes = phAntes;
  api.trabajando?.(true).catch?.(() => {});
  ultimoResultado = { estado: "hecho" };
  let dudaPendiente = null;
  parado = false;
  acciones = 0;
  proximoAviso = 400;
  siATodo = false;
  aprobacionPrevia = false;
  $("enviar").hidden = true;
  $("parar").hidden = false;
  await api.parar?.(false).catch(() => {});
  entrarMini();
  pintarMensaje(opc.mostrar || tarea, opc.mostrar ? "usuario operador" : "usuario", imagenes);
  if (!convId) { convId = nuevoIdConv(); convTitulo = (tarea || "Tarea con imágenes").replace(/\s+/g, " ").slice(0, 70); }
  historial.push({
    role: "user",
    content: imagenes.length
      ? [{ type: "input_text", text: tarea || "Mira las imágenes adjuntas." }, ...imagenes.map((u) => ({ type: "input_image", image_url: u }))]
      : tarea,
  });
  mostrarIndicador("Pensando…");
  try {
    for (let paso = 0; paso < CFG.maxPasos; paso++) {
      if (parado) {
        if (dudaPendiente) {
          ultimoResultado = { estado: "duda", pregunta: dudaPendiente };
          pintarMensaje(`⏸️ **En pausa, esperando tu respuesta:** ${dudaPendiente}\n\nContéstala en el panel del Operador y sigo.`, "agente duda");
        } else { ultimoResultado = { estado: "parado" }; pintarMensaje("Tarea parada.", "agente"); }
        break;
      }
      if (mensajesEnMarcha.length) {
        const nuevos = mensajesEnMarcha.splice(0);
        historial.push({ role: "user", content: `(Mensaje nuevo del usuario MIENTRAS trabajas — tenlo en cuenta desde ya y sigue con la tarea sin pararte; si cambia lo que estabas haciendo, adáptate):\n${nuevos.join("\n")}` });
      }
      compactarHistorial();
      controlParo = new AbortController();
      const r = await fetch(CFG.endpoint, {
        signal: controlParo.signal,
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${await tokenValido()}` },
        body: JSON.stringify({ input: historial, tarea, tareaId, grabacion, controlesWindows: CFG.plataforma === "win32", moverPuntero: true, modoTexto: true, entorno: "escritorio", sistema: CFG.plataforma === "darwin" ? "mac" : "windows", navegador: chromeConectado }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { const err = new Error(d.error || `Error ${r.status}`); err.comprar = r.status === 402; err.pausa = r.status === 402 || r.status === 429 || r.status >= 500; throw err; }
      historial.push(...(d.output || []));
      ultimoLoteSalida = new Set(d.output || []);
      if (d.coste) { costeTarea.visto = true; costeTarea.eur += Number(d.coste.pasoEur) || 0; costeTarea.pasos++; pintarCoste(); }

      for (const it of d.output || []) {
        if (it.type !== "function_call" || !["buscar_web", "leer_url"].includes(it.name)) continue;
        let a = {}; try { a = JSON.parse(it.arguments || "{}"); } catch {}
        pintarPaso(it.name === "buscar_web" ? `Buscando: ${a.consulta || ""}` : `Leyendo ${String(a.url || "").replace(/^https?:\/\//, "").slice(0, 60)}`);
        acciones++;
      }
      if (acciones >= proximoAviso) {
        proximoAviso += 400;
        if (desatendido) {
          if (acciones >= 400) { dudaPendiente = `Llevo ${acciones} acciones con «${desatendido.regla || "la tarea"}». ¿Sigo?`; parado = true; }
        } else {
          const sigue = await preguntar(`Llevo ${acciones} acciones con esta tarea. ¿Sigo?`, true);
          if (!/^sí/i.test(sigue)) { parado = true; quitarIndicador(); cerrarGrupoPasos(); pintarMensaje("Vale, paro aquí. Si quieres que siga, dímelo.", "agente"); break; }
        }
      }
      // 🖥️ Uso de ordenador nativo: el modelo manda acciones de ratón y teclado y recibe una captura de la ventana
      if (Array.isArray(d.computadora) && d.computadora.length) {
        if (d.texto) { cerrarGrupoPasos(); pintarMensaje(d.texto, "agente"); }
        for (const cc of d.computadora) {
          let rechazo = null, origen = null;
          for (const accion of cc.acciones || []) {
            if (parado) break;
            acciones++;
            let r = await api.accion("pantalla", { accion }, { confirmado: siATodo });
            (r.pasos || []).forEach(pasoVisible);
            if (r.confirmar) {
              let ok = aprobacionPrevia;
              aprobacionPrevia = false;
              if (!ok && permisoAutomatico(r.confirmar)) { ok = true; pintarPaso(`✔️ ${tareaProbada ? "Tarea ya probada" : "Modo sin preguntar"}: ${r.confirmar}`); }
              if (!ok && desatendido) { dudaPendiente = `Necesito tu permiso para: ${r.confirmar}`; parado = true; rechazo = "En pausa: se ha pedido permiso al usuario."; break; }
              if (!ok) ok = await confirmarAccion(r.confirmar);
              if (!ok) { rechazo = `El usuario NO ha permitido: ${r.confirmar}. No lo repitas; sigue con otra cosa o pregunta.`; break; }
              r = await api.accion("pantalla", { accion }, { confirmado: true });
              (r.pasos || []).forEach(pasoVisible);
            }
            origen = r.origen || null;
            const sal = String(r.salida || "");
            if (sal.includes("ACCESO_LOCAL:")) {
              const texto="Inicia sesión directamente en Aplifisa y confirma cuando hayas entrado.";
              if (desatendido) { dudaPendiente=texto; parado=true; }
              else await preguntar(texto,false);
              rechazo="Acción cancelada en la identificación. Revisa las ventanas y comprueba el acceso antes de continuar.";
              break;
            }
            if (/^(⛔|BLOQUEADO)|BLOQUEADO POR SEGURIDAD|NECESITA_ADMIN/.test(sal)) {
              if (/NECESITA_ADMIN/.test(sal)) avisoAdmin(sal.match(/«([^»]+)»/)?.[1] || "ese programa");
              rechazo = sal.slice(0, 400); break;
            }
            if (/^Error:/.test(sal)) { rechazo = sal.slice(0, 400); break; }
          }
          const cap = parado ? {salida:"Tarea en pausa."} : await api.accion("captura_pantalla", {}, {});
          if (/NECESITA_ADMIN/.test(String(cap.salida || ""))) avisoAdmin(String(cap.salida).match(/«([^»]+)»/)?.[1] || "ese programa");
          const causa = String(rechazo || (!cap.imagen && cap.salida) || "");
          const diagnostico = /NECESITA_ADMIN/.test(causa) ? "permiso"
            : /cursor/i.test(causa) ? "cursor" : /cubre|encima/i.test(causa) ? "tapado"
            : /desactualizada|cambió/i.test(causa) ? "desactualizada"
            : /BLOQUEADO|⛔|permitido/i.test(causa) ? "bloqueado"
            : rechazo ? "error" : !cap.imagen ? "sin_captura"
            : fotoAnterior === cap.imagen && cc.acciones?.some(a=>/^(click|double_click)$/.test(a.type)) ? "sin_cambio" : "ok";
          fotoAnterior = cap.imagen || null;
          if (diagnostico !== "ok") pintarPaso("⚠️ " + (diagnostico==="sin_cambio" ? "La imagen sigue igual después del clic" : causa.slice(0,160) || "Sin captura"));
          historial.push({
            type: "computer_call_output",
            ...(CFG.plataforma==="win32" ? {diagnostico, origen} : {}),
            call_id: cc.call_id,
            acknowledged_safety_checks: cc.comprobaciones || [],
            output: { type: "computer_screenshot", image_url: cap.imagen || PIXEL_VACIO },
          });
          if (cap.contexto && cap.imagen) historial.push({role:"user", content:"[Pantalla] " + cap.contexto});
          if (rechazo || !cap.imagen) historial.push({ role: "user", content: rechazo || `(No se pudo hacer la captura: ${String(cap.salida || "").slice(0, 300)})` });
        }
        // Solo las 2 últimas capturas van enteras (ahorro)
        const caps = historial.filter((i) => i.type === "computer_call_output");
        caps.slice(0, -2).forEach((i) => { if (i.output?.image_url) i.output.image_url = PIXEL_VACIO; });
        if (parado) continue;
        if (!d.llamadas || d.llamadas.length === 0) continue;
      }
      if (d.seguir) continue;
      if (!d.llamadas || d.llamadas.length === 0) {
        quitarIndicador();
        cerrarGrupoPasos();
        pintarMensaje(d.texto || "(sin respuesta)", "agente");
        ultimoResultado = { estado: "hecho", texto: d.texto || "" };
        // (aprende solo al terminar: ya no hace falta «Guardar como tarea»)
        return;
      }
      if (d.texto) { cerrarGrupoPasos(); pintarMensaje(d.texto, "agente"); }
      for (const ll of d.llamadas) {
        if (parado) break;
        let args = {};
        try { args = JSON.parse(ll.arguments || "{}"); } catch {}
        if (ll.macro) args.__macro = ll.macro;
        if (ll.soloMenus) args.__soloMenus = true;
        let salida;
        acciones++;
        try { salida = await ejecutarHerramienta(ll.name, args); }
        catch (e) {
          if (e instanceof Duda) { dudaPendiente = e.pregunta; parado = true; salida = "En pausa: la pregunta se ha enviado al usuario. Su respuesta llegará en el próximo mensaje."; }
          else { salida = `Error: ${e?.message || e}`; pintarPaso(`⚠️ ${salida}`); }
        }
        historial.push({ type: "function_call_output", call_id: ll.call_id, output: String(salida).slice(0, 20000) });
        // ver_pantalla: la captura se enseña al modelo como imagen justo después
        if (ultimaImagen) {
          historial.push({
            role: "user",
            content: [
              { type: "input_text", text: "(Captura de la ventana de trabajo tras tu última acción. Mírala: lo que ves manda sobre el texto si no coinciden. No es un mensaje nuevo del usuario.)" },
              { type: "input_image", image_url: ultimaImagen },
            ],
          });
          ultimaImagen = null;
        }
      }
      // Si se paró a mitad, se cierran las llamadas sin respuesta para que el historial siga siendo válido
      if (parado) {
        const hechas = new Set(historial.filter((i) => i.type === "function_call_output").map((i) => i.call_id));
        for (const ll of d.llamadas) if (!hechas.has(ll.call_id)) historial.push({ type: "function_call_output", call_id: ll.call_id, output: dudaPendiente ? "En pausa hasta que el usuario conteste." : "Tarea parada por el usuario." });
      }
    }
    if (!parado) ultimoResultado = { estado: "duda", pregunta: `He llegado al máximo de ${CFG.maxPasos} pasos. ¿Sigo?` };
    if (!parado) pintarMensaje(`He llegado al máximo de ${CFG.maxPasos} pasos. Dime "sigue" si quieres que continúe.`, "agente");
  } catch (e) {
    if (parado && (e?.name === "AbortError" || /abort/i.test(e?.message || ""))) {
      ultimoResultado = { estado: "parado" }; pintarMensaje("Tarea parada.", "agente");
      return;
    }
    ultimoResultado = { estado: "error", texto: e.message };
    // Tarea cortada a medias (límite, pago, fallo del servidor): se apunta para seguir justo ahí
    if (e.pausa || /Failed to fetch|NetworkError/i.test(e.message)) { try { localStorage.setItem("youai_pendiente", JSON.stringify({ convId, cuando: Date.now(), tarea: String(convTitulo || "").slice(0, 80) })); } catch {} }
    if (e.comprar) {
      const m = pintarMensaje(`💳 ${e.message}`, "agente");
      botonesEn(m, [["Ver planes", "principal", () => api.abrirExterno("https://youaioperator.com/#precios")]]);
    } else pintarMensaje(`Error: ${e.message}`, "agente error");
  } finally {
    if (window.__phAntes != null) $("entrada").placeholder = window.__phAntes;
    if (mensajesEnMarcha.length && !parado) { const resto = mensajesEnMarcha.splice(0).join("\n"); setTimeout(() => hacerTarea(resto, [], { mostrar: `↪︎ ${resto}` }), 300); }
    api.trabajando?.(false).catch?.(() => {});
    if (costeTarea.visto) { pintarCoste(true); pintarMensaje(`💶 Esta tarea nos ha costado **${eur(costeTarea.eur)}** · ${costeTarea.pasos} pasos de IA · ${Math.round((Date.now() - costeTarea.inicio) / 1000)} s _(solo lo ve el equipo)_`, "agente nota"); }
    quitarIndicador();
    cerrarGrupoPasos();
    api.finTarea().catch(() => {});
    desatendido = null;
    guardarConversacion();
    $("enviar").hidden = false;
    $("parar").hidden = true;
    salirMini(true); // vuelve la ventana normal para ver lo que ha hecho
    $("entrada").focus();
  }
}


// ── MODO CHAT: el chat normal de DropRAG (como la web), sin tocar el ordenador ──
const CHAT_ENDPOINT = "https://chatassistantstream-qxghxov5hq-ey.a.run.app";
const PROYECTO = "droprag-4cb81";
let modo = "agente";
// Producto: operador (sin modo chat en la interfaz)

function uidDeToken(t) {
  try { return JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).user_id || null; } catch { return null; }
}
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// El historial es uno solo para los dos modos: el chat recibe solo los mensajes de texto
function textoDe(item) {
  if (!item || (item.role !== "user" && item.role !== "assistant")) return null;
  if (typeof item.content === "string") return item.content;
  if (Array.isArray(item.content)) {
    const t = item.content.filter((c) => c.type === "input_text" || c.type === "output_text").map((c) => c.text).join("\n");
    return t || null;
  }
  return null;
}
function conversacionParaChat() {
  return historial
    .map((i) => ({ role: i.role, content: textoDe(i) }))
    .filter((m) => m.content && !m.content.startsWith("(Captura de la ventana"))
    .slice(-6);
}

async function leerStream(id, token) {
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${PROYECTO}/databases/(default)/documents/streams/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!r.ok) return null;
  const f = (await r.json()).fields || {};
  return { content: f.content?.stringValue || "", status: f.status?.stringValue || "", error: f.error?.stringValue || "" };
}

async function chatear(texto, imagenes = []) {
  parado = false;
  $("enviar").hidden = true;
  $("parar").hidden = false;
  pintarMensaje(texto, "usuario", imagenes);
  if (!convId) { convId = nuevoIdConv(); convTitulo = (texto || "Chat").replace(/\s+/g, " ").slice(0, 70); }
  const conversation = conversacionParaChat();
  historial.push({ role: "user", content: texto });
  if (imagenes.length) pintarMensaje("En el modo Chat todavía no puedo mirar imágenes. Si necesitas que las mire, cambia arriba a **Agente**.", "agente");
  mostrarIndicador("Pensando…");
  let burbuja = null;
  let respuesta = "";
  try {
    const token = await tokenValido();
    const uid = uidDeToken(token);
    if (!uid) throw new Error("Sesión no válida: vuelve a entrar");
    const requestId = "esc_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    let terminado = false;
    let fallo = null;
    let respuestaFinal = "";
    const peticion = fetch(CHAT_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        message: texto || "Hola",
        userId: uid,
        userName: "",
        requestId,
        conversation,
        language: "es",
        origen: "escritorio",
        userTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) fallo = d.details && r.status === 429 ? d.details : d.error || `Error ${r.status}`;
        else if (d.respuesta) respuestaFinal = d.respuesta;
      })
      .catch((e) => { fallo = e.message; })
      .finally(() => { terminado = true; });

    // Se va leyendo la respuesta mientras se escribe (igual que en la web)
    const pintar = (t) => {
      if (!t || t === respuesta) return;
      respuesta = t;
      quitarIndicador();
      if (!burbuja) burbuja = pintarMensaje(t, "agente");
      else { burbuja.innerHTML = markdown(t); alFinal(); }
    };
    while (!terminado && !parado) {
      await esperar(450);
      const s = await leerStream(requestId, token).catch(() => null);
      if (s) pintar(s.content);
      if (s?.status === "done" || s?.status === "error") break;
    }
    await peticion;
    if (parado) { pintarMensaje("Vale, paro.", "agente"); return; }
    const fin = await leerStream(requestId, token).catch(() => null);
    if (fin) pintar(fin.content);
    if (respuestaFinal) pintar(respuestaFinal);
    if (fallo && !respuesta) throw new Error(fallo);
    if (fin?.status === "error" && !respuesta) throw new Error(fin.error || "No se pudo responder");
    if (respuesta) historial.push({ role: "assistant", content: respuesta });
  } catch (e) {
    pintarMensaje(`Error: ${e.message}`, "agente error");
  } finally {
    quitarIndicador();
    guardarConversacion();
    $("enviar").hidden = false;
    $("parar").hidden = true;
    $("entrada").focus();
  }
}

function ponerModo(m) {
  modo = m === "chat" ? "chat" : "agente";
  try { localStorage.setItem("modo", modo); } catch {}

  document.body.dataset.modo = modo;
  $("entrada").placeholder = modo === "chat"
    ? "Pregunta lo que quieras: redactar, resumir, calcular, buscar en internet…"
    : "Encárgale un trabajo: «pasa las facturas de esta carpeta al Excel»…";
  const b = $("bienvenida");
  if (b) {
    b.querySelector("h1").textContent = "¿Qué trabajo le das a tu operador?";
    b.querySelector(".sub").textContent = modo === "chat"
      ? "El chat de DropRAG, como en la web: escribe, resume, calcula o busca en internet. Para que haga cosas en tus programas, cambia a Agente."
      : "Dale un encargo o enséñale una tarea: la hace en tus programas y la comprueba. Y si se la dejas programada, trabaja solo.";
  }
}


// ── HISTORIAL DE CONVERSACIONES ─────────────────────────────────────────────
let convId = null;
let convTitulo = "";
let conversaciones = [];

const nuevoIdConv = () => (Date.now().toString(36) + Math.random().toString(36).slice(2, 8)).toLowerCase();
function cuando(ms) {
  const d = new Date(ms), hoy = new Date();
  const mismoDia = d.toDateString() === hoy.toDateString();
  const ayer = new Date(hoy - 864e5).toDateString() === d.toDateString();
  const hora = d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  return mismoDia ? `Hoy, ${hora}` : ayer ? `Ayer, ${hora}` : d.toLocaleDateString("es-ES", { day: "numeric", month: "short" }) + `, ${hora}`;
}

async function guardarConversacion() {
  if (!convId || !historial.length) return;
  // Las imágenes no se guardan (ocupan mucho): queda la nota de que se adjuntaron
  const sinImagenes = historial.map((i) => {
    if (i.role !== "user" || !Array.isArray(i.content)) return i;
    const n = i.content.filter((c) => c.type === "input_image").length;
    const t = i.content.filter((c) => c.type === "input_text").map((c) => c.text).join("\n");
    return { role: "user", content: n ? `${t}\n[Se adjuntaron ${n} imagen(es).]` : t };
  });
  const copia = $("log").cloneNode(true);
  copia.querySelectorAll(".guardar-tarea, .trabajando, .boton-permiso").forEach((x) => x.remove());
  await api.convGuardar({ id: convId, titulo: convTitulo, historial: sinImagenes, html: copia.innerHTML }).catch(() => {});
  cargarConversaciones();
}

async function cargarConversaciones() {
  conversaciones = (await api.convListar().catch(() => [])) || [];
  pintarConversaciones();
}

function filaConv(c) {
  const b = document.createElement("button");
  b.className = "conv";
  b.dataset.abrirConv = c.id;
  b.innerHTML = '<span class="ico violeta"><svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></span><span class="info"><b></b><small></small></span><span class="borrar" title="Borrar">×</span>';
  b.querySelector("b").textContent = c.titulo;
  b.querySelector("small").textContent = cuando(c.actualizado);
  b.querySelector(".borrar").dataset.borrarConv = c.id;
  return b;
}

function pintarConversaciones() {
  const lista = $("listaHistorial");
  lista.innerHTML = "";
  if (!conversaciones.length) lista.innerHTML = '<p class="vacia">Aún no hay conversaciones. Se guardan solas cuando el agente termina.</p>';
  conversaciones.forEach((c) => lista.appendChild(filaConv(c)));
  const rec = document.querySelector("#log .recientes");
  if (rec) {
    rec.hidden = conversaciones.length === 0;
    const l = rec.querySelector(".lista-recientes");
    l.innerHTML = "";
    conversaciones.slice(0, 4).forEach((c) => l.appendChild(filaConv(c)));
  }
}

async function abrirConversacion(id) {
  if (!$("parar").hidden) return; // no mientras trabaja
  const c = await api.convLeer(id);
  if (!c) return;
  const meta = conversaciones.find((x) => x.id === id);
  convId = id;
  convTitulo = meta?.titulo || "Conversación";
  historial = c.historial || [];
  $("log").innerHTML = c.html || "";
  $("panelHistorial").hidden = true;
  alFinal();
  $("entrada").focus();
}

$("historialBtn").onclick = () => { $("panelHistorial").hidden = !$("panelHistorial").hidden; if (!$("panelHistorial").hidden) cargarConversaciones(); };
$("cerrarHistorial").onclick = () => { $("panelHistorial").hidden = true; };
document.addEventListener("click", async (e) => {
  const borrar = e.target.closest("[data-borrar-conv]");
  if (borrar) {
    e.stopPropagation();
    if (!confirm("¿Borrar esta conversación?")) return;
    await api.convBorrar(borrar.dataset.borrarConv);
    if (convId === borrar.dataset.borrarConv) convId = null;
    return cargarConversaciones();
  }
  const abrir = e.target.closest("[data-abrir-conv]");
  if (abrir) return abrirConversacion(abrir.dataset.abrirConv);
  if (e.target.closest("[data-ver-historial]")) { $("panelHistorial").hidden = false; cargarConversaciones(); return; }
  // Clic fuera del panel: se cierra
  if (!$("panelHistorial").hidden && !e.target.closest("#panelHistorial") && !e.target.closest("#historialBtn")) $("panelHistorial").hidden = true;
});

// ── PERMISO DE ACCESIBILIDAD (Mac): botón que abre directamente los Ajustes ──
function avisoAccesibilidad(nombreApp = "YouAI Operator") {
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
    ? "El operador puede trabajar en tus webs con la extensión de Chrome."
    : "Abre Chrome con la extensión del operador y tu cuenta iniciada para que también trabaje en webs.";
}
api.alCambiarNavegador(pintarChrome);
api.navegadorEstado().then(pintarChrome).catch(() => {});

// ── TAREAS GUARDADAS (memoria del agente) ───────────────────────────────────
let tareas = [];
let editandoId = null;
let editandoExtra = {}; // programas y nº de ejemplos que vienen de "Enséñame"
let mejorandoId = null;  // "Otro ejemplo": la grabación se fusiona con lo ya aprendido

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
    fila.innerHTML = '<span class="ico"><svg viewBox="0 0 24 24"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg></span><div class="info" title="Ver o editar"><b></b><small></small></div><button class="sec ejemplo" title="Enséñame otro ejemplo de esto: cuantos más casos vea, mejor lo hace">+ Ejemplo</button><button class="principal lanzar">Hacer</button>';
    fila.querySelector("b").textContent = t.nombre;
    fila.querySelector("small").textContent = (t.ejemplos > 1 ? `${t.ejemplos} ejemplos · ` : "") + String(t.instrucciones || "").replace(/[*#]/g, "").replace(/\s+/g, " ").slice(0, 90);
    fila.querySelector(".ejemplo").dataset.otroEjemplo = t.id;
    fila.querySelector(".info").dataset.editar = t.id;
    fila.querySelector(".lanzar").dataset.lanzar = t.id;
    lista.appendChild(fila);
  }
}

// 🎙 Dictar en cualquier caja: pulsas, hablas, vuelves a pulsar y el texto aparece en la caja
function ponerMicro(boton, caja) {
  if (!boton || !caja) return;
  let rec = null, flujo = null, trozos = [];
  boton.onclick = async () => {
    if (rec) { rec.stop(); return; }
    try { flujo = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { boton.textContent = "🎙 No hay micrófono"; return; }
    const tipo = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
    rec = new MediaRecorder(flujo, { ...(tipo ? { mimeType: tipo } : {}), audioBitsPerSecond: 24000 });
    trozos = [];
    rec.ondataavailable = (e) => e.data.size && trozos.push(e.data);
    rec.onstop = async () => {
      flujo.getTracks().forEach((t) => t.stop());
      rec = null;
      boton.textContent = "⏳ Pasándolo a texto…"; boton.disabled = true;
      try {
        const t = await transcribir(new Blob(trozos, { type: tipo || "audio/webm" }));
        caja.value = (caja.value ? caja.value.trim() + "\n" : "") + t;
        caja.dispatchEvent(new Event("input"));
      } catch (e) { pintarMensaje(`No he podido entender el audio (${e.message}). Prueba otra vez o escríbelo.`, "agente error"); }
      boton.disabled = false; boton.textContent = "🎙 Seguir hablando";
    };
    rec.start(1000);
    boton.textContent = "⏹ Parar y pasar a texto";
  };
}

// ❓ Lo que no le quedó claro al aprender: lo pregunta AL MOMENTO (no se queda escondido en las notas)
function preguntarDudas(t) {
  const txt = String(t?.instrucciones || "");
  const m = txt.match(/\*\*Dudas\*\*:?\s*([\s\S]*?)(\n\s*\*\*|$)/i);
  if (!m) return;
  const dudas = m[1].split(/\n/).map((l) => l.replace(/^\s*[-*•\d.)]+\s*/, "").trim()).filter((l) => l.length > 8 && !/^(ninguna|no hay)/i.test(l)).slice(0, 5);
  if (!dudas.length) return;
  const msg = pintarMensaje(`❓ **Me han quedado ${dudas.length === 1 ? "una duda" : `${dudas.length} dudas`} de «${t.nombre}».** Contéstamelas ahora y lo apunto para no tener que preguntarte nunca más:\n\n${dudas.map((d, i) => `${i + 1}. ${d}`).join("\n")}`, "agente");
  const caja = document.createElement("div");
  caja.className = "dudas-resp";
  caja.innerHTML = `<textarea rows="3" placeholder="Escribe aquí tus respuestas (1. …, 2. …) o pulsa 🎙 y contéstalas hablando"></textarea><button type="button" class="dudas-micro">🎙 Contestar hablando</button>`;
  msg.appendChild(caja);
  ponerMicro(caja.querySelector(".dudas-micro"), caja.querySelector("textarea"));
  botonesEn(msg, [
    ["Responder", "principal", () => {
      const r = caja.querySelector("textarea").value.trim();
      if (!r) return;
      caja.remove();
      hacerTarea(`Respuestas a tus dudas sobre la tarea «${t.nombre}» (programas: ${(t.programas || []).join(", ") || "—"}):\nDUDAS:\n${dudas.map((d, i) => `${i + 1}. ${d}`).join("\n")}\nRESPUESTAS DEL USUARIO:\n${r}\n\nApunta cada respuesta con apuntar_en_mapa en el programa que corresponda (frases claras, para usarlas siempre) y contesta solo «Apuntado» con un resumen de una línea. No hagas ninguna otra acción.`, [], { mostrar: `✍️ ${r}` });
    }],
    ["Ahora no", "sec", () => caja.remove()],
  ]);
}

function tareasParecidas(t) {
  const pal = (x) => new Set(String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9ñ]+/).filter((w) => w.length > 3));
  const mias = pal(`${t?.nombre || ""} ${(t?.programas || []).join(" ")} ${String(t?.instrucciones || "").slice(0, 600)}`);
  return (tareas || [])
    .filter((x) => x.id !== t?.id && !/^(📌|📚|🗺️)/u.test(x.nombre || ""))
    .map((x) => {
      const suyas = pal(`${x.nombre} ${(x.programas || []).join(" ")}`);
      let p = 0; for (const w of suyas) if (mias.has(w)) p++;
      if ((x.programas || []).some((pr) => (t?.programas || []).includes(pr))) p += 2;
      return { x, p };
    })
    .filter((y) => y.p >= 2).sort((a, b) => b.p - a.p).slice(0, 3).map((y) => y.x);
}
function pintarJuntar(t) {
  document.getElementById("editorJuntar")?.remove();
  const otras = tareasParecidas(t);
  if (!otras.length) return;
  const div = document.createElement("div");
  div.id = "editorJuntar";
  div.className = "editor-juntar";
  div.innerHTML = `<span>🧩 ¿Esto es parte de otra tarea? Júntalo para que sea una sola:</span>`;
  for (const o of otras) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "sec"; b.textContent = `Añadir a «${o.nombre}»`;
    b.onclick = async () => {
      div.querySelectorAll("button").forEach((x) => (x.disabled = true));
      b.textContent = "Juntando…";
      try {
        const r = await apiTareas("juntar", { destinoId: o.id, nombre: $("tareaNombre").value.trim(), instrucciones: $("tareaInstrucciones").value.trim(), programas: editandoExtra.programas || [], macro: editandoExtra.macro || undefined, datos: editandoExtra.datos || undefined, borrarId: editandoId || undefined });
        cerrarEditor();
        await cargarTareas();
        pintarMensaje(`🧩 Juntado en **«${r.nombre}»**: ahora es una sola tarea con todo lo que me has enseñado.`, "agente");
      } catch (e) {
        div.querySelectorAll("button").forEach((x) => (x.disabled = false));
        b.textContent = `Añadir a «${o.nombre}»`;
        pintarMensaje(`No he podido juntarlo: ${e.message}`, "agente error");
      }
    };
    div.appendChild(b);
  }
  $("tareaNombre").insertAdjacentElement("beforebegin", div);
}

function abrirEditor(t) {
  editandoId = t?.id || null;
  editandoExtra = { programas: t?.programas, ejemplos: t?.ejemplos, macro: t?.macro, datos: t?.datos };
  $("editorTitulo").textContent = t?.ejemplos > 1 ? `Lo aprendido con ${t.ejemplos} ejemplos` : editandoId ? "Editar lo aprendido" : "Guardar lo aprendido";
  $("tareaNombre").value = t?.nombre || "";
  $("tareaInstrucciones").value = t?.instrucciones || "";
  $("tareaBorrar").hidden = !editandoId;
  $("tareaError").hidden = true;
  $("editorTarea").hidden = false;
  // 🧩 ¿Es parte de otra tarea que ya sabe? Un botón para juntarlo en UNA sola (como debe ser)
  pintarJuntar(t);
  // 🎙 En el editor también se puede explicar hablando (se añade al final, p. ej. las respuestas a las dudas)
  if (!document.getElementById("editorMicro")) {
    const b = document.createElement("button");
    b.type = "button"; b.id = "editorMicro"; b.className = "dudas-micro";
    b.textContent = "🎙 Explicárselo hablando (se añade al final)";
    $("tareaInstrucciones").insertAdjacentElement("afterend", b);
    ponerMicro(b, $("tareaInstrucciones"));
  }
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
    await apiTareas("guardar", { id: editandoId || undefined, nombre, instrucciones, programas: editandoExtra.programas, ejemplos: editandoExtra.ejemplos, macro: editandoExtra.macro || undefined, datos: editandoExtra.datos || undefined });
    const nueva = !editandoId;
    cerrarEditor();
    await cargarTareas();
    if (!document.querySelector("#log .lista-tareas")) {
      pintarMensaje(`✓ ${nueva ? "Aprendido" : "Actualizado"}: **${nombre}**. Lo usaré en esta tarea y en cualquier otra parecida. Cuantos más ejemplos me enseñes (botón **+ Ejemplo**), mejor lo haré.`, "agente");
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

// ── MODO "ENSÉÑAME" ─────────────────────────────────────────────────────────
let relojGrabacion = null;
function empezarGrabacion(idMejorar = null) {
  if (!$("parar").hidden || !$("grabando").hidden) return;
  mejorandoId = idMejorar;
  const t = tareas.find((x) => x.id === idMejorar);
  $("grabandoNota").placeholder = t
    ? `Otro ejemplo de «${t.nombre}». (Opcional) ¿Qué cambia esta vez? p. ej. «ahora es una factura de venta»`
    : "(Opcional) Explica en una frase qué estás haciendo, p. ej. «Contabilizo las facturas de compra del mes»";
  api.grabarEmpezar();
  api.recetaInicio?.().catch?.(() => {}); // 🎬 clics, campos y teclas exactos (Windows)
  if ($("grabandoVoz").checked) vozEmpezar();
  const inicio = Date.now();
  $("grabandoNota").value = "";
  $("grabandoPasos").textContent = "0 pasos";
  $("grabando").hidden = false;
  clearInterval(relojGrabacion);
  relojGrabacion = setInterval(() => {
    const s = Math.round((Date.now() - inicio) / 1000);
    $("grabandoTiempo").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }, 1000);
}
api.alGrabar((e) => {
  if (e.pasos != null) $("grabandoPasos").textContent = `${e.pasos} ${e.pasos === 1 ? "paso" : "pasos"}`;
  if (e.limite) $("grabandoTerminar").click();
});
$("grabandoCancelar").onclick = async () => {
  clearInterval(relojGrabacion);
  api.recetaFin?.().catch?.(() => {});
  await vozParar(true);
  await api.grabarTerminar(true);
  $("grabando").hidden = true;
};
$("grabandoTerminar").onclick = async () => {
  clearInterval(relojGrabacion);
  const nota = $("grabandoNota").value.trim();
  const g = await api.grabarTerminar(false);
  let receta = [];
  try { receta = (await api.recetaFin?.()) || []; } catch {}
  const audioVoz = await vozParar();
  $("grabando").hidden = true;
  if (!g || !g.eventos.length) {
    pintarMensaje("No he visto ningún paso en otros programas. Pulsa **Enséñame**, cambia al programa y haz la tarea; luego vuelve y pulsa Terminar.", "agente");
    return;
  }
  let explicacion = "";
  if (audioVoz) {
    mostrarIndicador("Escuchando lo que me has explicado…");
    try { explicacion = await transcribir(audioVoz); } catch (e) { pintarMensaje(`No he podido transcribir tu explicación (${e.message}); aprendo solo de lo que has hecho.`, "agente error"); }
    quitarIndicador();
  }
  mostrarIndicador(mejorandoId ? "Aprendiendo de este nuevo ejemplo…" : "Entendiendo lo que has hecho…");
  try {
    const t = await apiTareas("desdeGrabacion", { eventos: g.eventos, imagenes: g.imagenes, receta, nota, explicacion: explicacion || undefined, segundos: g.segundos, mejorarId: mejorandoId || undefined });
    mejorandoId = null;
    quitarIndicador();
    abrirEditor(t);
    preguntarDudas(t);
  } catch (err) {
    quitarIndicador();
    pintarMensaje(`No he podido crear la tarea a partir de la grabación: ${err.message}`, "agente error");
  }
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
  if (e.target.closest("[data-ensename]")) empezarGrabacion();
  const ej = e.target.closest("[data-otro-ejemplo]");
  if (ej) empezarGrabacion(ej.dataset.otroEjemplo);
});

// ── ARRANQUE ────────────────────────────────────────────────────────────────
async function mostrarVista() {
  const s = await api.sesionLeer();
  $("login").hidden = !!s;
  $("chat").hidden = !s;
  $("salir").hidden = !s;
  $("nueva").hidden = !s;
  $("historialBtn").hidden = !s;
  $("operadorBtn").hidden = !s;
  if (s) { cargarTareas(); cargarConversaciones(); refrescarOperador(); }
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
// Continuar con Google: se entra en youaioperator.com con el navegador y la app recibe la sesión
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
  if (typeof ponerModo === "function") ponerModo(modo);
}
$("nueva").onclick = () => {
  if (!$("parar").hidden) return;
  historial = [];
  convId = null;
  ponerBienvenida();
  pintarTareas();
  pintarConversaciones();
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
$("parar").onclick = () => pararYa();
// 🔄 Actualización descargada: se instala sola en cuanto no hay ninguna tarea en marcha (avisa 30 s antes)
api.alActualizacion?.((version) => {
  const intentar = () => {
    if (tareaEnMarcha()) return setTimeout(intentar, 30000);
    const m = pintarMensaje(`🔄 Hay una versión nueva de YouAI Operator (${version}). Me actualizo solo en 30 segundos; no pierdes nada de lo aprendido.`, "agente nota");
    let cancelado = false;
    botonesEn(m, [["Actualizar ya", "principal", () => api.instalarActualizacion()], ["Ahora no", "sec", () => { cancelado = true; m.remove(); setTimeout(intentar, 3 * 3600 * 1000); }]]);
    setTimeout(() => { if (!cancelado && !tareaEnMarcha()) api.instalarActualizacion(); else if (!cancelado) intentar(); }, 30000);
  };
  intentar();
});
api.alActualizacionMac?.((version) => {
  const m = pintarMensaje(`🔄 Hay una versión nueva de YouAI Operator (${version}). En Mac se instala a mano: descárgala y arrástrala a Aplicaciones (no pierdes nada de lo aprendido).`, "agente nota");
  botonesEn(m, [["Descargar", "principal", () => api.abrirExterno("https://youaioperator.com/")]]);
});
// Latido del borde «trabajando» mientras hay una tarea en marcha; al cerrar la ventana se quita
setInterval(() => { if (tareaEnMarcha()) api.latido?.().catch?.(() => {}); }, 20000);
window.addEventListener("beforeunload", () => { try { api.trabajando?.(false); } catch {} });
// 🔓 Modo «sin preguntar» (se recuerda)
function pintarSinPreguntar() {
  const b = $("sinPreguntar"); if (!b) return;
  b.innerHTML = sinPreguntar() ? "🔓 <span><b>Sin preguntar</b><small>Trabaja solo; solo pregunta para borrar, firmar o pagar</small></span>" : "🔒 <span><b>Pregunta</b><small>Te pregunto antes de decisiones · pulsa para trabajar solo</small></span>";
  $("masBtn")?.classList.toggle("activo", sinPreguntar());
  b.classList.toggle("activo", sinPreguntar());
}
$("sinPreguntar")?.addEventListener("click", () => {
  try { localStorage.setItem("youai_sinPreguntar", sinPreguntar() ? "0" : "1"); } catch {}
  pintarSinPreguntar();
});
pintarSinPreguntar();
api.alParar?.(() => pararYa());
$("enviar").onclick = () => {
  const t = $("entrada").value.trim();
  if (!t && !adjuntos.length) return;
  if (tareaEnMarcha() && modo !== "chat") {
    mensajesEnMarcha.push(t);
    $("entrada").value = "";
    $("entrada").style.height = "auto";
    pintarMensaje(`${t}\n\n_↪︎ Se lo paso ahora mismo, sin pararle._`, "usuario");
    return;
  }
  const imagenes = adjuntos;
  adjuntos = [];
  pintarAdjuntos();
  $("entrada").value = "";
  $("entrada").style.height = "auto";
  if (modo === "chat") chatear(t, imagenes);
  else hacerTarea(t, imagenes);
};
$("entrada").addEventListener("input", () => {
  const e = $("entrada"); e.style.height = "auto"; e.style.height = Math.min(e.scrollHeight, 180) + "px";
});
$("entrada").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!$("enviar").hidden || tareaEnMarcha()) $("enviar").click(); }
});
$("encima").onchange = () => api.encima($("encima").checked);

(async () => {
  CFG = await api.config();
  const pintarVersion = (nueva) => { const v = $("versionApp"); if (v) v.textContent = `YouAI Operator v${CFG.version || "?"}` + (nueva ? ` · actualizando a v${nueva}…` : ""); };
  pintarVersion();
  api.alActualizacion?.((v) => pintarVersion(v));
  ponerBienvenida();
  await mostrarVista();
  if (CFG.plataforma === "darwin") {
    const p = await api.permisos(true);
    if (!p.accesibilidad) avisoAccesibilidad(p.app);
  } else if (CFG.plataforma !== "win32") {
    pintarMensaje("Aviso: este ordenador no es Windows ni Mac. El control de programas solo funciona en Windows y Mac.", "agente");
  }
})();

// Enséñame también desde la barra de escribir (siempre a mano, no solo en la portada)
$("composer").addEventListener("click", (e) => {
  if (e.target.closest("[data-ensename]") && $("parar").hidden) empezarGrabacion();
});

// ═══════════════════════════════════════════════════════════════════════════
// 🤖 OPERADOR: el agente trabaja solo cuando llega un archivo, a una hora o cada X minutos.
// Lo que no sabe o necesita permiso lo deja en "Dudas" y te avisa.
// ═══════════════════════════════════════════════════════════════════════════
let opEstado = null;
let opOcupado = false;
let opEditando = null;
const PLANTILLAS = {
  facturas: { nombre: "Contabilizar facturas nuevas", tipo: "carpeta", instrucciones: "Abre el archivo nuevo. Si es una factura, contabilízala en el programa de contabilidad como te enseñé y muévela a una subcarpeta «Contabilizadas». Si no es una factura o falta algún dato, pregúntame." },
  correo: { nombre: "Revisar el correo", tipo: "intervalo", cadaMin: 30, instrucciones: "Abre el correo y mira los mensajes nuevos sin leer. Si alguno trae una factura en PDF, guárdala en la carpeta Facturas del Escritorio. No contestes ni borres ningún correo." },
  "mañana": { nombre: "Revisión de cada mañana", tipo: "horario", hora: "09:00", instrucciones: "Revisa el registro de entrada de hoy y prepárame un resumen con lo que hay pendiente." },
};
const ESTADOS = { hecho: "Hecho", duda: "Esperando tu respuesta", error: "Error", trabajando: "Trabajando…", "en cola": "En cola", parado: "Parado" };
const hora = (ms) => new Date(ms).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
const textoNodo = (tag, txt, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; e.textContent = txt; return e; };

async function refrescarOperador() {
  opEstado = await api.opEstado().catch(() => null);
  if (!opEstado) return;
  $("opActivo").checked = !!opEstado.activo;
  $("opActivoTxt").textContent = opEstado.activo ? "Encendido: trabajando solo" : "Apagado";
  $("opParteHora").value = opEstado.parteHora || "";
  const dudas = opEstado.registro.filter((e) => e.estado === "duda");
  $("operadorBadge").hidden = !dudas.length;
  $("operadorBadge").textContent = dudas.length;
  $("opDudasCaja").hidden = !dudas.length;
  $("opDudasN").textContent = dudas.length;

  // Dudas
  const cd = $("opDudas"); cd.innerHTML = "";
  for (const e of dudas.slice().reverse()) {
    const d = document.createElement("div"); d.className = "duda-op";
    const info = document.createElement("div"); info.className = "info";
    info.appendChild(textoNodo("b", e.pregunta || "¿Cómo sigo?"));
    info.appendChild(textoNodo("small", `${e.regla} · ${hora(e.fecha)}`));
    const ta = document.createElement("textarea"); ta.rows = 2; ta.placeholder = "Tu respuesta (p. ej. «sí», «usa la cuenta 627», «sáltatela»)";
    const bs = document.createElement("div"); bs.className = "botones";
    const si = textoNodo("button", "Responder y seguir", "principal"); si.type = "button";
    const ver = textoNodo("button", "Ver", "sec"); ver.type = "button";
    const no = textoNodo("button", "Descartar", "sec"); no.type = "button";
    si.onclick = () => { if (ta.value.trim()) responderDuda(e, ta.value.trim()); else ta.focus(); };
    ver.onclick = () => { $("panelOperador").hidden = true; if (e.convId) abrirConversacion(e.convId); };
    no.onclick = async () => { await api.opAnotar({ id: e.id, estado: "parado", resumen: "Descartada por el usuario" }); refrescarOperador(); };
    bs.append(si, ver, no);
    d.append(info, ta, bs);
    cd.appendChild(d);
  }

  // Reglas
  const cr = $("opReglas"); cr.innerHTML = "";
  if (!opEstado.reglas.length) cr.appendChild(textoNodo("p", "Aún no hace nada solo. Empieza con una plantilla de arriba.", "vacia-op"));
  for (const r of opEstado.reglas) {
    const d = document.createElement("div"); d.className = "regla" + (r.activa ? "" : " off");
    const info = document.createElement("div"); info.className = "info";
    info.appendChild(textoNodo("b", r.nombre));
    const cuando = r.tipo === "carpeta" ? `Cuando llega un archivo a ${r.carpeta}` : r.tipo === "horario" ? `Cada día a las ${r.hora}` : `Cada ${r.cadaMin} min`;
    info.appendChild(textoNodo("small", cuando + (r.tipo !== "carpeta" && r.laborables ? " · de lunes a viernes" : "")));
    const ed = textoNodo("button", "Editar", "enlace"); ed.type = "button"; ed.onclick = () => abrirFormOp(r);
    const on = textoNodo("button", r.activa ? "Pausar" : "Activar", "enlace"); on.type = "button";
    on.onclick = async () => { await api.opRegla({ ...r, activa: !r.activa }).catch((x) => alert(x.message)); refrescarOperador(); };
    const bo = textoNodo("button", "Borrar", "enlace peligro-texto"); bo.type = "button";
    bo.onclick = async () => { if (confirm(`¿Borrar «${r.nombre}»?`)) { await api.opBorrar(r.id); refrescarOperador(); } };
    d.append(info, ed, on, bo);
    cr.appendChild(d);
  }

  // Hoy
  const hoy = new Date().toDateString();
  const ev = opEstado.registro.filter((e) => new Date(e.fecha).toDateString() === hoy).slice(-30).reverse();
  const ch = $("opHoy"); ch.innerHTML = "";
  if (!ev.length) ch.appendChild(textoNodo("p", "Hoy todavía no ha hecho nada.", "vacia-op"));
  for (const e of ev) {
    const d = document.createElement("div"); d.className = "evento " + String(e.estado || "").replace(/\s+/g, "-");
    d.appendChild(textoNodo("span", "", "punto"));
    const info = document.createElement("div"); info.className = "info";
    info.appendChild(textoNodo("b", `${hora(e.fecha)} · ${e.regla}`));
    info.appendChild(textoNodo("small", `${ESTADOS[e.estado] || e.estado}${e.resumen ? ` — ${e.resumen.replace(/[*#]/g, "").slice(0, 140)}` : e.motivo ? ` — ${e.motivo}` : ""}`));
    d.appendChild(info);
    if (e.convId) { d.style.cursor = "pointer"; d.onclick = () => { $("panelOperador").hidden = true; abrirConversacion(e.convId); }; }
    ch.appendChild(d);
  }
}

function abrirFormOp(r) {
  opEditando = r?.id || null;
  $("opForm").hidden = false;
  $("opNombre").value = r?.nombre || "";
  $("opTipo").value = r?.tipo || "carpeta";
  $("opCarpeta").value = r?.carpeta || "";
  $("opHora").value = r?.hora || "09:00";
  $("opCada").value = r?.cadaMin || 30;
  $("opLaborables").checked = r?.laborables !== false;
  $("opInstr").value = r?.instrucciones || "";
  $("opError").hidden = true;
  tipoOp();
  $("opNombre").focus();
}
function tipoOp() {
  const t = $("opTipo").value;
  $("opCampoCarpeta").hidden = t !== "carpeta";
  $("opCampoHora").hidden = t !== "horario";
  $("opCampoCada").hidden = t !== "intervalo";
  $("opLaborables").parentElement.hidden = t === "carpeta";
}
$("opTipo").onchange = tipoOp;
$("opNueva").onclick = () => abrirFormOp(null);
$("opCancelar").onclick = () => { $("opForm").hidden = true; opEditando = null; };
$("opElegir").onclick = async () => { const c = await api.opElegirCarpeta(); if (c) $("opCarpeta").value = c; };
$("opPlantillas").addEventListener("click", (e) => {
  const b = e.target.closest("[data-plantilla]");
  if (b) abrirFormOp(PLANTILLAS[b.dataset.plantilla]);
});
$("opForm").onsubmit = async (e) => {
  e.preventDefault();
  $("opError").hidden = true;
  const viejo = opEstado?.reglas.find((x) => x.id === opEditando) || {};
  try {
    await api.opRegla({
      ...viejo, id: opEditando || undefined, nombre: $("opNombre").value, tipo: $("opTipo").value, carpeta: $("opCarpeta").value,
      hora: $("opHora").value, cadaMin: $("opCada").value, laborables: $("opLaborables").checked, instrucciones: $("opInstr").value,
    });
    $("opForm").hidden = true; opEditando = null;
    if (!opEstado?.activo) { await api.opActivar(true); }
    refrescarOperador();
  } catch (err) {
    $("opError").textContent = String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
    $("opError").hidden = false;
  }
};
$("opActivo").onchange = async () => { await api.opActivar($("opActivo").checked); refrescarOperador(); siguienteOperador(); };
$("opParteHora").onchange = () => api.opParteHora($("opParteHora").value);
$("opVerParte").onclick = async () => { $("panelOperador").hidden = true; pintarParte(await api.opParte()); };
$("operadorBtn").onclick = () => { $("panelOperador").hidden = !$("panelOperador").hidden; if (!$("panelOperador").hidden) { refrescarOperador(); if (typeof pintarWa === "function") pintarWa(); if (typeof pintarObs === "function") pintarObs(); } };
$("cerrarOperador").onclick = () => { $("panelOperador").hidden = true; };

function pintarParte(p) {
  if (!p) return;
  const l = (xs) => xs.slice(0, 15).map((e) => `- ${hora(e.fecha)} · **${e.regla}**${e.resumen ? `: ${e.resumen.replace(/\n+/g, " ").slice(0, 160)}` : ""}`).join("\n");
  pintarMensaje(
    `📋 **Parte del día** (${new Date().toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" })})\n\n` +
    `**Hecho: ${p.hechas.length}**\n${l(p.hechas) || "- Nada todavía"}\n\n` +
    (p.dudas.length ? `**Esperando tu respuesta: ${p.dudas.length}**\n${p.dudas.slice(0, 15).map((e) => `- **${e.regla}**: ${e.pregunta}`).join("\n")}\n\n` : "") +
    (p.errores.length ? `**Con error: ${p.errores.length}**\n${l(p.errores)}` : ""),
    "agente"
  );
}

// Coge la siguiente tarea de la cola cuando la app está libre
function appLibre() { return $("parar").hidden && $("grabando").hidden && $("pregunta").hidden && $("editorTarea").hidden && !$("chat").hidden; }
async function siguienteOperador() {
  if (opOcupado || !opEstado?.activo || !appLibre()) return;
  const t = await api.opSiguiente().catch(() => null);
  if (!t) return;
  opOcupado = true;
  try {
    if (modo !== "agente") ponerModo("agente");
    historial = []; convId = nuevoIdConv(); convTitulo = `🤖 ${t.regla}`;
    $("log").innerHTML = "";
    await api.opAnotar({ id: t.id, estado: "trabajando", convId });
    refrescarOperador();
    const texto = `[Tarea automática del operador «${t.regla}». Motivo: ${t.motivo}]\n\n${t.instrucciones}\n\n` +
      `(Trabajas sin nadie delante. Si te falta un dato, algo no encaja con lo que te enseñaron o necesitas permiso para enviar, pagar o borrar, pregúntalo con preguntar_usuario o confirmar_con_usuario: la tarea quedará en pausa hasta que el usuario conteste. No adivines.)`;
    tareaProbada = probadas().has(`regla:${t.regla}`);
    try { await hacerTarea(texto, [], { desatendido: true, regla: t.regla, mostrar: `🤖 ${t.regla} · ${t.motivo}` }); } finally { tareaProbada = false; }
    const r = ultimoResultado;
    if (r.estado === "hecho") marcarProbada(`regla:${t.regla}`);
    await api.opAnotar({ id: t.id, estado: r.estado, resumen: String(r.texto || "").slice(0, 400), pregunta: r.pregunta || "", convId });
    if (r.estado === "duda") {
      api.opAviso(`Tengo una duda · ${t.regla}`, r.pregunta);
      // Y al móvil, para contestar desde donde estés
      if ((waInfo?.moviles || []).length) apiBuzon("avisar", { duda: true, dudaId: t.id, titulo: t.regla, texto: String(r.pregunta || "") }).catch(() => {});
    }
    if (r.estado === "error") api.opAviso(`No he podido · ${t.regla}`, r.texto);
  } finally {
    opOcupado = false;
    refrescarOperador();
    setTimeout(siguienteOperador, 1500);
    setTimeout(() => typeof siguienteWa === "function" && siguienteWa(), 1500);
  }
}

// Contestas una duda: retoma esa conversación justo donde se quedó
async function responderDuda(e, respuesta) {
  if (!$("parar").hidden || opOcupado) { alert("Espera a que termine la tarea en curso."); return; }
  opOcupado = true;
  try {
    $("panelOperador").hidden = true;
    if (modo !== "agente") ponerModo("agente");
    if (e.convId) await abrirConversacion(e.convId);
    else { historial = []; convId = nuevoIdConv(); convTitulo = `🤖 ${e.regla}`; $("log").innerHTML = ""; }
    await api.opAnotar({ id: e.id, estado: "trabajando", convId });
    await hacerTarea(`Respuesta a tu pregunta «${e.pregunta}»: ${respuesta}\n\nSigue con la tarea donde la dejaste.`, [], { desatendido: true, regla: e.regla, mostrar: respuesta });
    const r = ultimoResultado;
    if (e.wa) await cerrarWa(e.id, e.wa, e.waEncargo, r);
    else {
      await api.opAnotar({ id: e.id, estado: r.estado, resumen: String(r.texto || "").slice(0, 400), pregunta: r.pregunta || "", convId });
      if (r.estado === "duda" && (waInfo?.moviles || []).length) apiBuzon("avisar", { duda: true, dudaId: e.id, titulo: e.regla, texto: String(r.pregunta || "") }).catch(() => {});
    }
  } finally {
    opOcupado = false;
    refrescarOperador();
    setTimeout(siguienteOperador, 1500);
  }
}

api.alOperador((ev) => {
  if (ev.tipo === "hay") siguienteOperador();
  if (ev.tipo === "parte" && appLibre()) pintarParte(ev.parte);
  if (ev.tipo === "aviso") pintarMensaje(`⚠️ ${ev.texto}`, "agente error");
});
setInterval(siguienteOperador, 5000);

// ═══════════════════════════════════════════════════════════════════════════
// 🎙️ DICTADO: pulsa el micro, habla y vuelve a pulsar. Solo graba mientras está en rojo.
// ═══════════════════════════════════════════════════════════════════════════
let grabadora = null;
let trozos = [];
let corteMicro = null;
async function empezarDictado() {
  if (!(await api.microPermiso())) { pintarMensaje("No tengo permiso para el micrófono. Actívalo en Ajustes del Sistema › Privacidad y seguridad › Micrófono.", "agente error"); return; }
  let flujo;
  try { flujo = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { pintarMensaje("No he podido abrir el micrófono.", "agente error"); return; }
  const tipo = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
  grabadora = new MediaRecorder(flujo, tipo ? { mimeType: tipo } : undefined);
  trozos = [];
  grabadora.ondataavailable = (e) => { if (e.data.size) trozos.push(e.data); };
  grabadora.onstop = async () => {
    flujo.getTracks().forEach((t) => t.stop());
    $("micro").classList.remove("grabando");
    clearTimeout(corteMicro);
    const blob = new Blob(trozos, { type: grabadora?.mimeType || "audio/webm" });
    grabadora = null;
    if (blob.size < 1500) return;
    $("micro").disabled = true;
    const antes = $("entrada").placeholder;
    $("entrada").placeholder = "Transcribiendo…";
    try {
      const b64 = await new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = mal; r.readAsDataURL(blob); });
      const url = CFG.endpoint.replace(/agenteNavegadorPaso$/, "agenteDictado");
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await tokenValido()}` }, body: JSON.stringify({ audio: b64, mime: blob.type }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
      const e = $("entrada");
      e.value = (e.value ? e.value.trimEnd() + " " : "") + (d.texto || "");
      e.dispatchEvent(new Event("input"));
      e.focus();
      if (modoDirecto && e.value.trim()) $("enviar").click(); // ⚡ modo directo: hablar = ordenar
    } catch (err) {
      pintarMensaje(`No he podido transcribir: ${err.message}`, "agente error");
    } finally {
      $("micro").disabled = false;
      $("entrada").placeholder = antes;
    }
  };
  grabadora.start(1000);
  $("micro").classList.add("grabando");
  corteMicro = setTimeout(() => grabadora?.state === "recording" && grabadora.stop(), 120000); // máx. 2 minutos
}
$("micro").onclick = () => { if (grabadora?.state === "recording") grabadora.stop(); else empezarDictado(); };

// ═══════════════════════════════════════════════════════════════════════════
// ⚡ PRUEBA EN 2 MINUTOS: 5 facturas de ejemplo → Excel → operador que salta solo
// ═══════════════════════════════════════════════════════════════════════════
function botonesEn(div, lista) {
  const fila = document.createElement("div");
  fila.className = "demo-botones";
  for (const [texto, clase, accion] of lista) {
    const b = document.createElement("button");
    b.type = "button"; b.className = clase; b.textContent = texto;
    b.onclick = () => { fila.querySelectorAll("button").forEach((x) => (x.disabled = true)); accion(); };
    fila.appendChild(b);
  }
  div.appendChild(fila);
  alFinal();
}

async function pruebaRapida() {
  if (!$("parar").hidden || opOcupado) return;
  let d;
  try { d = await api.demoPreparar(); } catch (e) { pintarMensaje(`No he podido preparar la prueba: ${e.message}`, "agente error"); return; }
  ponerModo("agente");
  historial = []; convId = null; $("log").innerHTML = "";
  pintarMensaje("⚡ **Prueba en 2 minutos**\n\nHe dejado 5 facturas de ejemplo en *Documentos › YouAI Prueba › Facturas*. Ahora las leo una a una y las paso a un Excel. Mira cómo trabaja 👇", "agente");
  await hacerTarea(
    `Lee con leer_archivo las facturas PDF de la carpeta «${d.carpeta}» (son 5). Crea con crear_excel el archivo «${d.excel}» (modo "nuevo", hoja "Facturas") con las columnas Fecha, Proveedor, NIF, Nº factura, Concepto, Base, IVA, Total: una fila por factura, con totales en Base, IVA y Total. Comprueba que la suma de los totales cuadra con los PDF, abre el Excel con abrir_programa para que lo vea y dime en dos frases qué has hecho y cuánto suman.`,
    [], { mostrar: "Pasa las 5 facturas de la carpeta a un Excel" }
  );
  if (ultimoResultado.estado !== "hecho") return;
  const m = pintarMensaje("**¿Y si llegan más facturas?** Conviértelo en **operador**: vigilo esa carpeta y cada factura nueva la añado al Excel yo solo, sin que me lo pidas.", "agente");
  botonesEn(m, [
    ["🤖 Conviértelo en operador", "principal", () => activarOperadorDemo(d)],
    ["Abrir la carpeta", "sec", () => api.demoAbrir(d.raiz)],
  ]);
}

async function activarOperadorDemo(d) {
  try {
    const est = await api.opEstado();
    const ya = est.reglas.find((r) => r.carpeta === d.carpeta);
    await api.opRegla({
      ...(ya || {}),
      nombre: "Facturas de prueba → Excel",
      tipo: "carpeta",
      carpeta: d.carpeta,
      activa: true,
      instrucciones: `Lee la factura nueva con leer_archivo y añádela con crear_excel (modo "añadir", hoja "Facturas") al archivo «${d.excel}», con las mismas columnas: Fecha, Proveedor, NIF, Nº factura, Concepto, Base, IVA, Total. Si no es una factura, no la añadas y dímelo. No toques nada más.`,
    });
    await api.opActivar(true);
    await refrescarOperador();
  } catch (e) {
    pintarMensaje(`No he podido activar el operador: ${String(e.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")}`, "agente error");
    return;
  }
  const m = pintarMensaje("✅ **Operador encendido.** Estoy vigilando la carpeta de facturas.\n\nAhora haz como si te llegara una factura por correo: pulsa el botón (o arrastra tú cualquier PDF a la carpeta) y mira cómo salto solo.", "agente");
  botonesEn(m, [["📄 Suelta una factura nueva", "principal", async () => {
    const ruta = await api.demoOtraFactura();
    pintarMensaje(`He dejado *${ruta.split(/[\\/]/).pop()}* en la carpeta. En unos segundos el operador la detecta y la añade al Excel él solo…`, "agente");
  }]]);
}

$("log").addEventListener("click", (e) => { if (e.target.closest("[data-prueba]")) pruebaRapida(); });

// ═══════════════════════════════════════════════════════════════════════════
// 🔎 PRIMER DÍA: el operador conoce tu ordenador, como una persona nueva en la oficina.
// Pide permiso, mira qué programas usas y dónde están tus papeles (solo nombres),
// se conecta a internet (extensión de Chrome) y te propone sus primeros trabajos.
// ═══════════════════════════════════════════════════════════════════════════
const RECON_CLAVE = "youai_reconocido_v1";

function presentarse() {
  if (!$("parar").hidden || opOcupado) return;
  ponerModo("agente");
  historial = []; convId = null; $("log").innerHTML = "";
  const m = pintarMensaje(
    "👋 **Hola, soy tu nuevo operador.**\n\n" +
    "Como cualquier persona el primer día, antes de ponerme a trabajar quiero conocer tu ordenador: **qué programas y qué webs de trabajo usas de verdad** (no solo lo que tienes instalado), dónde guardas los documentos y si puedo entrar en internet.\n\n" +
    "Primero miro **nombres**: de programas, de archivos y de las webs de trabajo que más visitas. Después, para entender **a qué te dedicas**, leo por encima tus documentos más recientes (no los personales: DNI, nóminas, médicos… nunca). **Solo leo: no abro programas, no cambio, no envío y no borro nada.** Para resumirlos uso la IA en servidores de la UE, que no los guarda.",
    "agente"
  );
  botonesEn(m, [
    ["🎙️ Primero te cuento quién soy y a qué me dedico", "principal", () => presentacionHablada(true)],
    ["Vale, conoce mi ordenador", "sec", () => conocerOrdenador()],
    ["Ahora no", "sec", () => { try { localStorage.setItem(RECON_CLAVE, "aplazado"); } catch {} ponerBienvenida(); pintarTareas(); }],
  ]);
}

function listaPasos(div, textos) {
  const ul = document.createElement("ul");
  ul.className = "recon-pasos";
  const items = textos.map((t) => { const li = document.createElement("li"); li.textContent = t; ul.appendChild(li); return li; });
  div.appendChild(ul);
  alFinal();
  return items;
}

async function conocerOrdenador() {
  const m = pintarMensaje("🔎 **Conociendo tu ordenador…**", "agente");
  const pasos = listaPasos(m, ["Mirando qué programas usas de verdad (abiertos y de los últimos días)", "Mirando qué webs de trabajo usas más (Gmail, tu CRM, tu banco…)", "Buscando tus carpetas de trabajo", "Pensando en qué te puedo ayudar"]);
  pasos[0].classList.add("en-curso");
  let r;
  try {
    const [res] = await Promise.all([api.reconocer(), esperar(1400)]);
    r = res;
  } catch (e) {
    pasos[0].classList.replace("en-curso", "mal");
    pintarMensaje(`No he podido mirar el ordenador: ${e.message}. Puedes enseñarme una tarea directamente con **● Enséñame**.`, "agente error");
    return;
  }
  for (let i = 0; i < pasos.length; i++) {
    pasos[i].classList.remove("en-curso"); pasos[i].classList.add("ok");
    if (pasos[i + 1]) { pasos[i + 1].classList.add("en-curso"); await esperar(650); }
  }
  try { localStorage.setItem(RECON_CLAVE, String(Date.now())); } catch {}
  await esperar(300);
  pintarReconocimiento(r);
}

const GRUPOS = [
  ["contabilidad", "🧾 Contabilidad y facturación", ["contabilidad", "facturacion", "nominas"]],
  ["erp", "🗂️ Gestión / ERP", ["erp"]],
  ["crm", "🤝 CRM y clientes", ["crm", "soporte"]],
  ["oficina", "📊 Oficina", ["hoja", "texto", "presentacion", "pdf"]],
  ["correo", "📬 Correo y mensajes", ["correo", "mensajes"]],
  ["web", "🌐 Navegadores", ["navegador"]],
  ["firma", "🏛️ Firma y certificados", ["firma"]],
  ["nube", "☁️ Nube", ["nube"]],
];

function chips(div, titulo, lista) {
  if (!lista.length) return;
  const g = document.createElement("div");
  g.className = "recon-grupo";
  g.appendChild(textoNodo("span", titulo, "recon-tit"));
  const c = document.createElement("div");
  c.className = "recon-chips";
  for (const n of lista) c.appendChild(textoNodo("span", n, "recon-chip"));
  g.appendChild(c);
  div.appendChild(g);
}

function trabajosPosibles(r) {
  // Primero lo que USAS (abierto o usado estos días, y las webs que más visitas); lo solo instalado, al final
  const usados = r.programas.filter((p) => p.ahora || p.ultimo);
  const base = usados.length ? usados : r.programas;
  const todo = [...(r.webs || []).map((w) => ({ nombre: w.nombre, tipo: w.tipo, web: true })), ...base];
  const de = (...tipos) => todo.filter((p) => tipos.includes(p.tipo));
  const conta = de("contabilidad", "facturacion");
  const erp = de("erp");
  const crm = de("crm");
  const hoja = de("hoja");
  const correo = de("correo");
  const texto = de("texto");
  const portal = de("portal", "firma");
  const banca = de("banca");
  const tienda = de("tienda");
  const facturas = r.carpetas.reduce((s, c) => s + c.facturas, 0);
  const t = [];
  const web = (p) => p?.web ? " (en Chrome)" : "";
  if (correo.length && conta.length) t.push({ i: "🧾", t: `Facturas de ${correo[0].nombre} a ${conta[0].nombre}`, d: `Cada factura que te llegue a ${correo[0].nombre} la meto en ${conta[0].nombre}${web(conta[0])} como lo haces tú.`, nota: `Paso una factura de ${correo[0].nombre} a ${conta[0].nombre}`, web: correo[0].web || conta[0].web });
  else if (conta.length) t.push({ i: "🧾", t: `Pasar las facturas a ${conta[0].nombre}`, d: `Cada factura que llegue la registro en ${conta[0].nombre}${web(conta[0])} como lo haces tú.`, nota: `Registro una factura de compra en ${conta[0].nombre}`, web: conta[0].web });
  if (correo.length) t.push({ i: "📬", t: `Ordenar ${correo[0].nombre}`, d: `Reviso ${correo[0].nombre} cada media hora, guardo facturas y documentos en su carpeta y te aviso de lo importante. Sin contestar ni borrar nada.`, nota: `Reviso ${correo[0].nombre} y guardo las facturas en su carpeta`, web: correo[0].web });
  if (crm.length) t.push({ i: "🤝", t: `Tener ${crm[0].nombre} al día`, d: `Paso a ${crm[0].nombre} los correos, llamadas y presupuestos de cada cliente.`, nota: `Actualizo un cliente en ${crm[0].nombre} con su último correo`, web: crm[0].web });
  if (erp.length) t.push({ i: "🗂️", t: `Registrar pedidos en ${erp[0].nombre}`, d: `Los pedidos que lleguen los doy de alta en ${erp[0].nombre}: cliente, artículos y cantidades.`, nota: `Doy de alta un pedido en ${erp[0].nombre}`, web: erp[0].web });
  if (banca.length) t.push({ i: "🏦", t: "Cuadrar el banco", d: "Entro en tu banca online, descargo los movimientos y te digo qué cobros y pagos no cuadran. Nunca hago pagos sin tu permiso.", nota: "Descargo los movimientos del banco y los comparo con las facturas", web: true });
  if (portal.length) t.push({ i: "🏛️", t: `Trámites en ${portal[0].nombre}`, d: "Lo dejo todo preparado en el portal. La firma con tu certificado la pones siempre tú.", nota: `Preparo un trámite en ${portal[0].nombre}`, web: portal[0].web });
  if (tienda.length) t.push({ i: "🛒", t: `Pedidos de ${tienda[0].nombre}`, d: `Paso los pedidos nuevos de ${tienda[0].nombre} a tu Excel o a tu programa y preparo los envíos.`, nota: `Paso los pedidos nuevos de ${tienda[0].nombre}`, web: tienda[0].web });
  const redes = de("redes");
  if (redes.length) t.push({ i: "📣", t: `Llevar tus redes (${redes.slice(0, 3).map((x) => x.nombre).join(", ")})`, d: "Preparo las publicaciones de la semana, te aviso de comentarios y mensajes que piden respuesta y te hago el resumen de cómo van. Publicar o responder, siempre con tu OK.", nota: `Preparo una publicación para ${redes[0].nombre}`, web: true });
  const cobros = de("cobros");
  if (cobros.length) t.push({ i: "💳", t: `Cobros de ${cobros[0].nombre} al día`, d: `Saco los cobros y las comisiones de ${cobros[0].nombre}, los paso a tu hoja de ingresos y te aviso de los que fallan.`, nota: `Paso los cobros del mes de ${cobros[0].nombre} a la hoja de ingresos`, web: true });
  const nombreHoja = !hoja.length || hoja[0].nombre === "Excel" ? "el Excel" : /Google/.test(hoja[0].nombre) ? "la hoja de Google" : hoja[0].nombre;
  if (hoja.length || facturas) t.push({ i: "📊", t: `Llevar ${nombreHoja} de gastos al día`, d: facturas ? `He visto ${facturas} documentos que parecen facturas o albaranes. Los paso a una hoja y la mantengo actualizada.` : "Paso tus facturas en PDF a una hoja con totales y la mantengo actualizada.", prueba: true });
  if (texto.length) t.push({ i: "📝", t: "Preparar presupuestos y cartas", d: `Con tus plantillas de ${texto[0].nombre}: los dejo hechos para que solo los revises.`, nota: `Preparo un presupuesto con mi plantilla de ${texto[0].nombre}`, web: texto[0].web });
  t.push({ i: "☀️", t: "Un resumen cada mañana", d: "A las 9:00 te dejo lo pendiente del día: correos importantes, facturas nuevas y dudas.", plantilla: "mañana" });
  return { lista: t.slice(0, 6), facturas };
}

function cuandoUso(p) {
  if (p.ahora) return "abierto ahora";
  if (!p.ultimo) return "";
  const d = Math.floor((Date.now() - p.ultimo) / 86400000);
  return d <= 0 ? "hoy" : d === 1 ? "ayer" : `hace ${d} días`;
}

function pintarReconocimiento(r) {
  const sistema = r.plataforma === "darwin" ? "Mac" : r.plataforma === "win32" ? "PC" : "ordenador";
  const m = pintarMensaje(`**Ya conozco tu ${sistema}.** Esto es con lo que trabajas:`, "agente");
  const usados = r.programas.filter((p) => p.ahora || p.ultimo);
  const sinUso = r.programas.filter((p) => !p.ahora && !p.ultimo);
  if (usados.length) chips(m, "🖥️ Programas que usas", usados.map((p) => `${p.nombre} · ${cuandoUso(p)}`));
  if ((r.webs || []).length) chips(m, "🌐 Webs de trabajo que más usas (últimos 30 días)", r.webs.slice(0, 14).map((w) => w.nombre));
  if ((r.otros || []).length) chips(m, "🧰 Otros programas que usas", r.otros.map((p) => `${p.nombre} · ${cuandoUso(p)}`));
  if (sinUso.length) chips(m, "Instalados, pero no los usas estos días", sinUso.map((p) => p.nombre));
  const navs = r.navegadores || [];
  if (navs.length) {
    const leidos = navs.filter((n) => n.leido).map((n) => n.nombre);
    const sinPermiso = navs.filter((n) => !n.leido && n.motivo === "permiso").map((n) => n.nombre);
    const p = textoNodo("p", `🧭 Historial revisado (solo webs de trabajo): ${leidos.join(", ") || "ninguno"}.` + (sinPermiso.length ? ` No he podido leer ${sinPermiso.join(", ")}: en Mac hace falta darme «Acceso total al disco» en Ajustes › Privacidad y seguridad.` : ""), "recon-carpetas");
    m.appendChild(p);
  }
  if (!r.programas.length && !(r.webs || []).length) m.appendChild(textoNodo("p", `He visto ${r.totalProgramas} programas, pero ninguno de oficina que conozca. No pasa nada: me enseñas el tuyo y aprendo a usarlo.`));
  const conDocs = r.carpetas.filter((c) => c.total);
  if (conDocs.length) {
    const p = document.createElement("p");
    p.className = "recon-carpetas";
    p.textContent = "📁 " + conDocs.map((c) => `${c.nombre}: ${c.pdf} PDF, ${c.excel} hojas de cálculo, ${c.word} documentos${c.facturas ? ` (${c.facturas} parecen facturas o albaranes)` : ""}`).join(" · ");
    m.appendChild(p);
  }
  alFinal();
  pintarInternet(r);
  if ((r.recientes || []).length) leerDocumentos(r);
  else pintarTrabajos(r);
}

// Lee por encima los documentos recientes y las webs que usa para deducir a qué se dedica (solo lectura)
async function leerDocumentos(r) {
  const docs = r.recientes.slice(0, 12);
  const webs = (r.webs || []).slice(0, 12).map((w) => w.nombre).join(", ");
  const progs = [...r.programas, ...(r.otros || [])].filter((p) => p.ahora || p.ultimo).map((p) => p.nombre).join(", ");
  await hacerTarea(
    `Eres un empleado nuevo conociendo el trabajo de tu jefe. Para entender A QUÉ SE DEDICA, lee por encima (con leer_archivo, solo el primer trozo de cada uno) estos documentos recientes de su ordenador:\n${docs.map((d) => `- ${d.ruta}`).join("\n")}\n\n` +
    `Además sabes que usa estos programas: ${progs || "—"}; y estas webs de trabajo: ${webs || "—"}.\n\n` +
    `REGLAS: solo lectura. No abras programas, no hagas clic, no muevas ni cambies archivos. Si un documento es personal (salud, nóminas, DNI, temas familiares), no lo resumas: sáltalo sin comentarlo.\n\n` +
    `Escribe «Lo que deduzco de tu trabajo»: a qué te dedicas y en qué proyectos o productos trabajas; con qué clientes, proveedores u organismos (solo nombres de empresa); qué tipo de documentos y tareas se repiten (facturas, presupuestos, contratos, informes…); y 5 trabajos concretos que te podría quitar, de más a menos tiempo ahorrado. Sé concreto con lo que has leído y no inventes. Termina con 2-3 preguntas sobre lo que no tengas claro.`,
    [], { mostrar: "📄 Lee por encima mis documentos recientes para entender a qué me dedico (solo leer)" }
  );
  if (ultimoResultado.estado === "hecho" && ultimoResultado.texto) {
    const deduccion = String(ultimoResultado.texto).slice(0, 9000);
    const m = pintarMensaje("**¿Lo he entendido bien?** Si es así, me lo guardo como el contexto de tu empresa. Si no, corrígeme aquí abajo (escribiendo o con el micro).", "agente");
    botonesEn(m, [
      ["Sí, guárdalo", "principal", () => guardarContexto(deduccion, false)],
      ["Corregir", "sec", () => { $("entrada").value = "Corrección sobre lo que has deducido de mi trabajo: "; $("entrada").focus(); }],
    ]);
  }
  // Siguiente paso natural: abrir sus programas y webs (solo mirar) para conocerlos por dentro
  conocerAFondo(r);
  pintarTrabajos(r);
}

// 🔍 CONOCER TU TRABAJO A FONDO: con tu permiso entra en los programas y webs que usas, SOLO MIRANDO,
// y se hace una idea de tu empresa (proveedores, clientes, tipo de documentos, lo pendiente).
// Te enseña lo que ha entendido y solo lo guarda si tú dices que sí.
function conocerAFondo(r) {
  const usados = [...r.programas, ...(r.otros || [])].filter((p) => (p.ahora || p.ultimo) && !["navegador", "nube"].includes(p.tipo)).map((p) => ({ nombre: p.nombre, web: false, tipo: p.tipo }));
  const webs = (r.webs || []).map((w) => ({ nombre: w.nombre, web: true, tipo: w.tipo }));
  const opciones = [...webs, ...usados].slice(0, 14);
  if (!opciones.length) { pintarMensaje("No he encontrado programas o webs de trabajo que uses estos días. Ábrelos y vuelve a pulsar **Conoce mi ordenador**.", "agente"); return; }
  const m = pintarMensaje("🔍 **Ahora, como haría una persona nueva, voy a abrir tus programas y webs para conocerlos por dentro.** Marca dónde entro. Entro **solo a mirar**: no hago clic en nada que cambie algo, no envío, no borro y no pago. Lo que entienda te lo enseño y solo lo guardo si me dices que sí.", "agente");
  const lista = document.createElement("div");
  lista.className = "recon-elige";
  for (const o of opciones) {
    const l = document.createElement("label");
    const c = document.createElement("input"); c.type = "checkbox"; c.checked = o.tipo !== "banca"; c.value = JSON.stringify(o);
    l.append(c, document.createTextNode(` ${o.web ? "🌐" : "🖥️"} ${o.nombre}${o.tipo === "banca" ? " (desmarcado: tú decides)" : ""}`));
    lista.appendChild(l);
  }
  m.appendChild(lista);
  botonesEn(m, [["Entra y mira (solo mirar)", "principal", () => {
    const elegidos = [...lista.querySelectorAll("input:checked")].map((c) => JSON.parse(c.value));
    lista.querySelectorAll("input").forEach((c) => (c.disabled = true));
    if (elegidos.length) explorar(elegidos);
  }]]);
}

async function explorar(elegidos) {
  if (elegidos.some((e) => e.web) && !chromeConectado) pintarMensaje("Para las webs necesito estar en tu Chrome (extensión). Las que no pueda abrir me las salto.", "agente");
  const lista = elegidos.map((e) => `- ${e.nombre} (${e.web ? "web: ábrela en Chrome con web_navegar / web_leer_pagina" : "programa del ordenador: ábrelo con abrir_programa y míralo con leer_ventana"})`).join("\n");
  await hacerTarea(
    `Eres un empleado nuevo en su primer día. El usuario te da permiso para MIRAR (solo mirar) estos programas y webs para entender su trabajo:\n${lista}\n\n` +
    `REGLAS ESTRICTAS: solo lectura. Puedes abrir el programa o la web, cambiar de pestaña o sección y desplazarte para leer. NO pulses botones que creen, envíen, borren, paguen, guarden o modifiquen nada; no escribas en formularios; no abras correos uno a uno salvo para leer el asunto y el remitente; en el banco no entres en operaciones; en las redes sociales no abras mensajes privados ni publiques ni respondas nada. Si algo pide contraseña o permiso, sáltalo y sigue.\n\n` +
    `Al terminar, escribe un resumen claro titulado «Lo que he entendido de tu trabajo» con: para qué usa cada programa o web; con quién trabaja (proveedores, clientes, organismos que se repiten, solo nombres de empresa); qué tipo de documentos y tareas se repiten; qué parece pendiente; y las 5 tareas concretas que le podrías quitar, de más a menos tiempo ahorrado. Nada de datos personales sensibles, contraseñas, importes de cuentas ni números de tarjeta o cuenta.`,
    [], { mostrar: `🔍 Conoce mi trabajo: entra en ${elegidos.map((e) => e.nombre).join(", ")} (solo mirar)` }
  );
  if (ultimoResultado.estado !== "hecho" || !ultimoResultado.texto) return;
  const resumen = String(ultimoResultado.texto).slice(0, 9000);
  const m = pintarMensaje("**¿Me guardo esto como el contexto de tu empresa?** Así lo tendré en cuenta en cada tarea, como un empleado que ya conoce la casa. Puedes editarlo o borrarlo cuando quieras en «Lo que me has enseñado».", "agente");
  botonesEn(m, [
    ["Sí, guárdalo", "principal", async () => {
      try {
        const ya = tareas.find((t) => t.nombre.startsWith("📌 Contexto"));
        await apiTareas("guardar", { id: ya?.id, nombre: "📌 Contexto de mi empresa", instrucciones: resumen });
        await cargarTareas();
        pintarMensaje("📌 Guardado. A partir de ahora trabajo sabiendo cómo es tu empresa.", "agente");
      } catch (e) { pintarMensaje(`No he podido guardarlo: ${e.message}`, "agente error"); }
    }],
    ["No, gracias", "sec", () => pintarMensaje("Vale, no guardo nada.", "agente")],
  ]);
}

// Con tu permiso: mira la pantalla (sin tocar nada) y te dice en qué estás trabajando
async function mirarPantalla() {
  await hacerTarea(
    "Haz UNA captura con ver_pantalla (o leer_ventana de la ventana activa) y dime, en 4-6 frases: qué programas o webs tengo abiertos, en qué parece que estoy trabajando y qué 2-3 tareas de las que ves me podrías quitar tú. NO hagas clic, no escribas, no abras ni cambies nada: solo mira.",
    [], { mostrar: "👀 Echa un vistazo a lo que tengo abierto (sin tocar nada)" }
  );
}

// Internet: la extensión es la "llave" para que el operador entre en tu Chrome
function pintarInternet(r) {
  if (r.chrome.conectado || chromeConectado) { pintarMensaje("🌐 **Internet: listo.** Estoy conectado a tu Chrome, así que también puedo trabajar en webs.", "agente"); return; }
  if (!r.chrome.instalado) {
    const m = pintarMensaje("🌐 **Para trabajar en internet necesito Chrome** (o Edge) y no lo veo instalado. Con él puedo entrar en webs de proveedores, portales y tu correo web.", "agente");
    botonesEn(m, [["Descargar Chrome", "principal", () => api.abrirExterno("https://www.google.com/chrome/")]]);
    return;
  }
  const chromeAbierto = r.programas.some((p) => (p.nombre === "Chrome" || p.nombre === "Edge") && p.ahora);
  const texto = r.chrome.extension
    ? (chromeAbierto
      ? "🌐 **Chrome está abierto, pero la extensión no está conectada conmigo.** Pulsa el icono de la extensión en Chrome e inicia sesión con tu misma cuenta; me conecto solo."
      : "🌐 **Ya tengo la llave de tu Chrome, pero ahora no está abierto.** Ábrelo (con tu cuenta iniciada en la extensión) y me conecto solo.")
    : "🌐 **Para trabajar también en internet necesito entrar en tu Chrome.** Es una extensión: como darme una llave de la oficina. Se añade con un botón y la puedes quitar cuando quieras.";
  const m = pintarMensaje(texto, "agente");
  const estado = textoNodo("p", "", "recon-espera");
  let esperando = false;
  const marcar = (v) => {
    if (!v || !esperando) return;
    esperando = false;
    estado.textContent = "";
    pintarMensaje("✅ **Ya estoy en tu Chrome.** Ahora puedo trabajar en tus programas y en internet.", "agente");
  };
  api.alCambiarNavegador(marcar);
  const lista = r.chrome.extension
    ? [["Ya lo he abierto", "principal", () => { esperando = true; estado.textContent = "Esperando a Chrome…"; api.navegadorEstado().then(marcar); }]]
    : [["Añadir a Chrome", "principal", () => { esperando = true; estado.textContent = "Te he abierto la página. Pulsa «Añadir a Chrome» y vuelve aquí: me conecto solo."; api.abrirExterno(CFG.urlExtension); }],
       ["Ahora no", "sec", () => {}]];
  botonesEn(m, lista);
  m.appendChild(estado);
}

function pintarTrabajos(r) {
  const { lista } = trabajosPosibles(r);
  const m = pintarMensaje("**Por lo que veo, esto te lo puedo quitar de encima.** Elige uno y enséñamelo una vez haciéndolo tú; a partir de ahí lo hago yo:", "agente");
  const grid = document.createElement("div");
  grid.className = "recon-trabajos";
  for (const t of lista) {
    const c = document.createElement("div");
    c.className = "recon-trabajo";
    c.appendChild(textoNodo("span", t.i, "recon-ico"));
    const info = document.createElement("div");
    info.appendChild(textoNodo("b", t.t));
    info.appendChild(textoNodo("small", t.d));
    c.appendChild(info);
    const b = document.createElement("button");
    b.type = "button";
    if (t.prueba) { b.className = "principal"; b.textContent = "Verlo ahora"; b.onclick = () => pruebaRapida(); }
    else if (t.plantilla) { b.className = "sec"; b.textContent = "Activar"; b.onclick = () => { $("panelOperador").hidden = false; abrirFormOp(PLANTILLAS[t.plantilla]); }; }
    else {
      b.className = "sec"; b.textContent = "● Enséñamelo";
      b.onclick = () => {
        // Para APRENDER basta con mirarte (también en Chrome). La extensión solo hace falta para hacerlo yo después.
        if (t.web && !chromeConectado) pintarMensaje("Te miro igual mientras lo haces en Chrome. Para que luego lo haga yo solo, tendré que estar conectado a tu Chrome (la extensión con tu cuenta iniciada).", "agente");
        empezarGrabacion();
        $("grabandoNota").value = t.nota;
        pintarMensaje(`🔴 **Te estoy mirando.** Ve a ${t.t.toLowerCase().includes("web") ? "Chrome" : "tu programa"} y haz la tarea como siempre. Cuando acabes, vuelve y pulsa **Terminar**.`, "agente");
      };
    }
    c.appendChild(b);
    grid.appendChild(c);
  }
  m.appendChild(grid);
  // Un solo paso claro; el resto, plegado en «Más cosas»
  const fin = pintarMensaje("**Siguiente paso: enséñame tu primera tarea.** Elige una de arriba y pulsa **● Enséñamelo**, o cuéntame aquí abajo qué es lo que más tiempo te quita (escribiendo o con el micro).", "agente");
  const mas = document.createElement("details");
  mas.className = "recon-mas";
  const sum = document.createElement("summary"); sum.textContent = "Más cosas que puedo hacer para conocerte mejor";
  mas.appendChild(sum);
  fin.appendChild(mas);
  botonesEn(mas, [
    ["📚 Estudiar tus programas en internet", "sec", () => estudiarProgramas(r)],
    ["📎 Leer cursos o manuales que me pases", "sec", () => pasarCursos()],
    ["👁️ Observarte trabajar unos días", "sec", async () => { await api.observarActivar(true); pintarObs(); pintarMensaje("👁️ **Modo aprendiz encendido.** Trabaja como siempre: cada minuto anoto solo qué programa y qué ventana usas (nada de teclas ni capturas; banca y contraseñas, nunca). En unas horas, en *Operador › Modo aprendiz › ¿Qué me puedes quitar?*, te digo en qué se te va el tiempo. Lo apagas cuando quieras.", "agente"); }],
    ["⚡ Ver la prueba de 2 minutos", "sec", () => pruebaRapida()],
  ]);
  $("entrada").placeholder = "Ej.: cada mañana bajo las facturas del correo y las paso a ContaSol…";
  $("entrada").focus();
}

$("log").addEventListener("click", (e) => { if (e.target.closest("[data-reconocer]")) presentarse(); if (e.target.closest("[data-presentar]")) presentacionHablada(); if (e.target.closest("[data-cursos]")) pasarCursos(); });

// Primera vez que entras: se presenta solo
(async () => {
  for (let i = 0; i < 40 && $("chat").hidden; i++) await esperar(500);
  let visto = null;
  try { visto = localStorage.getItem(RECON_CLAVE); } catch {}
  if ($("chat").hidden) return;
  if (mostrarAviso()) return; // primero el aviso; al aceptarlo se presenta
  if (!visto && $("parar").hidden) presentarse();
})();

// ═══════════════════════════════════════════════════════════════════════════
// 📱 WHATSAPP: tu equipo le escribe por WhatsApp y el operador lo hace en este ordenador.
// Las dudas le llegan al móvil y se contestan desde ahí. Solo móviles vinculados pueden darle encargos.
// ═══════════════════════════════════════════════════════════════════════════
const colaWa = [];
let waInfo = null;

async function apiBuzon(op, datos = {}) {
  const url = CFG.endpoint.replace(/agenteNavegadorPaso$/, "operadorBuzon");
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await tokenValido()}` },
    body: JSON.stringify({ op, ...datos }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
  return d;
}

async function pintarWa() {
  try { waInfo = await apiBuzon("estado"); } catch { waInfo = null; }
  if (!waInfo) { $("waEstado").textContent = "No puedo conectar con el servidor ahora mismo."; return; }
  $("waNombre").value = waInfo.nombre || "";
  const cm = $("waMoviles"); cm.innerHTML = "";
  for (const tel of waInfo.moviles || []) {
    const d = document.createElement("div"); d.className = "wa-movil";
    d.appendChild(textoNodo("span", `✅ +${tel}`));
    const x = textoNodo("button", "Quitar", "enlace peligro-texto"); x.type = "button";
    x.onclick = async () => { if (confirm(`¿Desconectar +${tel}?`)) { await apiBuzon("desvincular", { telefono: tel }).catch(() => {}); pintarWa(); } };
    d.appendChild(x); cm.appendChild(d);
  }
  $("waConectar").textContent = (waInfo.moviles || []).length ? "Conectar otro móvil" : "Conectar mi WhatsApp";
  if (!waInfo.configurado) $("waEstado").textContent = "El WhatsApp del operador aún no está activado en el servidor.";
}

$("waNombre").addEventListener("change", async () => {
  try { const r = await apiBuzon("nombre", { nombre: $("waNombre").value }); $("waNombre").value = r.nombre; } catch {}
});
$("waConectar").onclick = async () => {
  try {
    const { codigo, numero } = await apiBuzon("codigo");
    const caja = $("waCodigo"); caja.hidden = false; caja.innerHTML = "";
    caja.appendChild(textoNodo("span", "Desde tu móvil, manda este mensaje por WhatsApp" + (numero ? ` al +${numero}` : "") + ":"));
    caja.appendChild(textoNodo("b", `VINCULAR ${codigo}`, "cod"));
    if (numero) {
      const a = document.createElement("button"); a.type = "button"; a.className = "sec"; a.textContent = "Abrir WhatsApp con el mensaje";
      a.onclick = () => api.abrirExterno(`https://wa.me/${numero}?text=${encodeURIComponent("VINCULAR " + codigo)}`);
      caja.appendChild(a);
    }
    caja.appendChild(textoNodo("small", " Caduca en 15 minutos."));
    // Comprobamos cada pocos segundos si ya está vinculado
    let n = 0;
    const antes = (waInfo?.moviles || []).length;
    const t = setInterval(async () => {
      if (++n > 60) return clearInterval(t);
      const e = await apiBuzon("estado").catch(() => null);
      if (e && (e.moviles || []).length > antes) { clearInterval(t); caja.hidden = true; pintarWa(); pintarMensaje(`📱 **WhatsApp conectado.** Ya puedes escribirle a ${e.nombre} desde el móvil.`, "agente"); }
    }, 5000);
  } catch (e) { alert(e.message); }
};

// Recoge encargos y respuestas del móvil (y deja un latido para saber que el ordenador está encendido)
async function recogerWa() {
  if ($("chat").hidden) return;
  let r;
  try { r = await apiBuzon("recoger"); } catch { return; }
  for (const m of r.mensajes || []) colaWa.push(m);
  if (colaWa.length) siguienteWa();
}
setInterval(recogerWa, 15000);
setTimeout(recogerWa, 4000);

async function siguienteWa() {
  if (opOcupado || !appLibre() || !colaWa.length) return;
  const m = colaWa.shift();
  if (m.tipo === "respuesta") {
    const est = await api.opEstado().catch(() => null);
    const duda = est?.registro.find((e) => e.id === m.dudaId && e.estado === "duda");
    if (duda) await responderDuda(duda, m.texto);
    setTimeout(siguienteWa, 1500);
    return;
  }
  // Encargo nuevo desde WhatsApp
  opOcupado = true;
  const id = "wa-" + m.id;
  try {
    if (modo !== "agente") ponerModo("agente");
    historial = []; convId = nuevoIdConv(); convTitulo = `📱 ${m.texto.slice(0, 50)}`;
    $("log").innerHTML = "";
    await api.opAnotar({ id, regla: `📱 WhatsApp +${m.de}`, motivo: "encargo por WhatsApp", estado: "trabajando", convId, wa: m.de, waEncargo: m.id });
    refrescarOperador();
    const texto = `[Encargo recibido por WhatsApp de un móvil autorizado de la empresa]\n\n${m.texto}\n\n` +
      `(Trabajas sin nadie delante. Si te falta un dato o necesitas permiso para enviar, pagar o borrar, pregúntalo con preguntar_usuario o confirmar_con_usuario: la pregunta le llegará por WhatsApp y la tarea quedará en pausa. No adivines. Al terminar, resume en 2-3 frases qué has hecho, para mandárselo por WhatsApp.)`;
    await hacerTarea(texto, [], { desatendido: true, regla: "WhatsApp", mostrar: `📱 ${m.texto}` });
    await cerrarWa(id, m.de, m.id, ultimoResultado);
  } finally {
    opOcupado = false;
    refrescarOperador();
    setTimeout(siguienteWa, 1500);
    setTimeout(siguienteOperador, 1500);
  }
}

// Al terminar (o pausarse) una tarea: anota y avisa por WhatsApp
async function cerrarWa(id, movil, encargoId, r) {
  await api.opAnotar({ id, estado: r.estado, resumen: String(r.texto || "").slice(0, 400), pregunta: r.pregunta || "", convId });
  const limpio = (t) => String(t || "").replace(/\[ref[^\]]*\]/g, "").trim();
  if (r.estado === "duda") await apiBuzon("avisar", { a: movil, duda: true, dudaId: id, encargoId, texto: limpio(r.pregunta) }).catch(() => {});
  else if (r.estado === "error") await apiBuzon("avisar", { a: movil, encargoId, texto: `⚠️ No he podido terminarlo: ${limpio(r.texto).slice(0, 600)}` }).catch(() => {});
  else await apiBuzon("avisar", { a: movil, encargoId, texto: `✅ Hecho.\n\n${limpio(r.texto).slice(0, 1500)}` }).catch(() => {});
}
setTimeout(() => { if (!$("chat").hidden) pintarWa(); }, 3000);

// ═══════════════════════════════════════════════════════════════════════════
// 👁️ MODO APRENDIZ: te observa trabajar (solo programa y ventana, cada minuto) y después
// te dice en qué se te va el tiempo y qué te puede quitar. Tú lo enciendes y lo apagas.
// ═══════════════════════════════════════════════════════════════════════════
const durH = (min) => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`);
async function pintarObs() {
  const r = await api.observarEstado().catch(() => null);
  if (!r) return;
  $("obsActivo").checked = r.activo;
  $("obsTxt").textContent = r.activo ? "Encendido: aprendiendo de cómo trabajas" : "Apagado";
  $("obsChip").hidden = !r.activo;
  $("obsResumen").textContent = r.minutos
    ? `He observado ${durH(r.minutos)} en ${r.dias} ${r.dias === 1 ? "día" : "días"}. Donde más tiempo: ${r.programas.slice(0, 4).map((p) => `${p.nombre} (${durH(p.min)})`).join(", ")}.`
    : r.activo ? "Trabaja como siempre. En unas horas ya tendré algo que contarte." : "";
  $("obsAnalizar").hidden = r.minutos < 30;
  $("obsBorrar").hidden = !r.minutos;
}
$("obsActivo").onchange = async () => { await api.observarActivar($("obsActivo").checked); pintarObs(); };
$("obsBorrar").onclick = async () => { if (confirm("¿Borrar todo lo observado?")) { await api.observarBorrar(); pintarObs(); } };
$("obsAnalizar").onclick = async () => {
  const r = await api.observarEstado();
  $("panelOperador").hidden = true;
  const lista = r.ventanas.map((v) => `- ${v.programa}${v.titulo ? ` · «${v.titulo}»` : ""}: ${durH(v.min)}`).join("\n");
  await hacerTarea(
    `Durante ${r.dias} ${r.dias === 1 ? "día" : "días"} he observado (con su permiso) en qué programas y ventanas trabaja el usuario. Total: ${durH(r.minutos)}.\n\n${lista}\n\n` +
    `NO hagas ninguna acción en el ordenador. Solo analiza y responde con: 1) en qué se le va el tiempo, en 3-4 frases; 2) las 5 tareas repetitivas que más tiempo le ahorrarías tú, de más a menos, con el tiempo aproximado que ahorra cada una a la semana; 3) para cada una, qué tendría que enseñarte con «Enséñame». Sé concreto con lo que ves en los títulos de las ventanas.`,
    [], { mostrar: "👁️ ¿Qué me puedes quitar de lo que me has visto hacer?" }
  );
};
setInterval(() => { if (!$("chat").hidden) pintarObs(); }, 5 * 60 * 1000);
setTimeout(() => { if (!$("chat").hidden) pintarObs(); }, 3500);


// ═══════════════════════════════════════════════════════════════════════════
// 🎙️ ENSÉÑAME HABLANDO: mientras haces la tarea le explicas en voz alta el porqué y las reglas.
// Solo graba mientras dura «Enséñame» y si marcas la casilla. Máx. 10 minutos.
// ═══════════════════════════════════════════════════════════════════════════
let vozRec = null, vozTrozos = [], vozFlujo = null, vozCorte = null;
async function vozEmpezar() {
  if (!(await api.microPermiso())) { $("grabandoVoz").checked = false; pintarMensaje("No tengo permiso para el micrófono: grabo solo lo que haces, sin tu voz.", "agente error"); return; }
  try { vozFlujo = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { $("grabandoVoz").checked = false; return; }
  const tipo = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
  vozRec = new MediaRecorder(vozFlujo, { ...(tipo ? { mimeType: tipo } : {}), audioBitsPerSecond: 24000 });
  vozTrozos = [];
  vozRec.ondataavailable = (e) => { if (e.data.size) vozTrozos.push(e.data); };
  vozRec.start(1000);
  $("grabandoVozEstado").hidden = false;
  $("grabandoVozEstado").textContent = "🔴 Te escucho: ve explicándome lo que haces y por qué.";
  vozCorte = setTimeout(() => { if (vozRec?.state === "recording") { vozRec.pause(); $("grabandoVozEstado").textContent = "Llevamos 10 minutos: dejo de escuchar, pero sigo mirando lo que haces."; } }, 10 * 60 * 1000);
}
function vozParar(descartar = false) {
  return new Promise((ok) => {
    clearTimeout(vozCorte);
    $("grabandoVozEstado").hidden = true;
    if (!vozRec) return ok(null);
    const rec = vozRec; vozRec = null;
    rec.onstop = () => {
      vozFlujo?.getTracks().forEach((t) => t.stop()); vozFlujo = null;
      const blob = new Blob(vozTrozos, { type: rec.mimeType || "audio/webm" });
      vozTrozos = [];
      ok(descartar || blob.size < 3000 ? null : blob);
    };
    try { rec.stop(); } catch { ok(null); }
  });
}
// Mientras está la casilla marcada y ya se está grabando, se puede activar en caliente
$("grabandoVoz").onchange = () => { if ($("grabandoVoz").checked && !$("grabando").hidden && !vozRec) vozEmpezar(); else if (!$("grabandoVoz").checked && vozRec) vozRec.pause(); };
async function transcribir(blob) {
  const b64 = await new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = mal; r.readAsDataURL(blob); });
  const url = CFG.endpoint.replace(/agenteNavegadorPaso$/, "agenteDictado");
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await tokenValido()}` }, body: JSON.stringify({ audio: b64, mime: blob.type }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d.error || `Error ${r.status}`) + (d.detalle ? ` (${d.detalle})` : ""));
  return String(d.texto || "").trim();
}


// ═══════════════════════════════════════════════════════════════════════════
// 🎙️ EL PRIMER DÍA, HABLANDO: le cuentas quién eres, a qué se dedica tu empresa y cuál será su
// trabajo, como a una persona nueva. Lo convierte en «📌 Contexto de mi empresa» (si dices que sí).
// ═══════════════════════════════════════════════════════════════════════════
async function presentacionHablada(despuesOrdenador = false) {
  const m = pintarMensaje(
    "🎙️ **Cuéntame, como a alguien que empieza hoy:**\n" +
    "- Quién eres y a qué se dedica tu empresa.\n" +
    "- Con quién trabajáis: clientes, proveedores, organismos.\n" +
    "- Qué programas y webs usáis.\n" +
    "- Qué trabajo quieres que haga yo, y qué cosas no debo hacer nunca.\n\n" +
    "Habla tranquilo, hasta 10 minutos. Cuando acabes, pulsa **He terminado**.", "agente");
  if (!(await api.microPermiso())) { pintarMensaje("No tengo permiso para el micrófono. Puedes escribírmelo aquí abajo.", "agente error"); return; }
  let flujo;
  try { flujo = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { pintarMensaje("No he podido abrir el micrófono.", "agente error"); return; }
  const tipo = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
  const rec = new MediaRecorder(flujo, { ...(tipo ? { mimeType: tipo } : {}), audioBitsPerSecond: 24000 });
  const trozos = [];
  rec.ondataavailable = (e) => { if (e.data.size) trozos.push(e.data); };
  const estado = textoNodo("p", "🔴 Te escucho… 0:00", "grabando-voz-estado");
  m.appendChild(estado);
  const inicio = Date.now();
  const reloj = setInterval(() => { const x = Math.round((Date.now() - inicio) / 1000); estado.textContent = `🔴 Te escucho… ${Math.floor(x / 60)}:${String(x % 60).padStart(2, "0")}`; }, 1000);
  const fin = new Promise((ok) => { rec.onstop = ok; });
  const corte = setTimeout(() => rec.state === "recording" && rec.stop(), 10 * 60 * 1000);
  rec.start(1000);
  botonesEn(m, [["He terminado", "principal", () => rec.state === "recording" && rec.stop()], ["Cancelar", "sec", () => { trozos.length = 0; rec.state === "recording" && rec.stop(); }]]);
  await fin;
  clearInterval(reloj); clearTimeout(corte);
  flujo.getTracks().forEach((t) => t.stop());
  estado.remove();
  const blob = new Blob(trozos, { type: rec.mimeType || "audio/webm" });
  if (blob.size < 3000) { pintarMensaje("No te he oído nada. Si prefieres, escríbemelo aquí abajo.", "agente"); return; }
  let texto = "";
  for (;;) {
    mostrarIndicador("Escuchándote…");
    try { texto = await transcribir(blob); quitarIndicador(); break; }
    catch (e) {
      quitarIndicador();
      const err = pintarMensaje(`No he podido pasar tu voz a texto: ${e.message}`, "agente error");
      // No se pierde lo que has dicho: se puede reintentar con la misma grabación
      const otra = await new Promise((ok) => botonesEn(err, [["Reintentar", "principal", () => ok(true)], ["Lo escribo yo", "sec", () => ok(false)]]));
      if (!otra) { $("entrada").placeholder = "Cuéntame quién eres, a qué se dedica tu empresa y qué quieres que haga…"; $("entrada").focus(); return; }
    }
  }
  if (!texto) { pintarMensaje("No he entendido nada. ¿Lo intentamos otra vez?", "agente"); return; }
  await hacerTarea(
    `El usuario se ha presentado hablando, como a un empleado nuevo. Esto es lo que ha dicho (transcrito):\n«${texto.slice(0, 8000)}»\n\n` +
    `NO hagas nada en el ordenador. Escribe una ficha clara titulada «Lo que he entendido de tu empresa» con apartados: Quién es y a qué se dedica la empresa · Con quién trabaja (clientes, proveedores, organismos) · Programas y webs · Mi trabajo (lo que quiere que haga, en tareas concretas) · Reglas y cosas que NUNCA debo hacer · Dudas que tengo (lo que no ha quedado claro). Usa sus palabras y no inventes nada que no haya dicho.`,
    [], { mostrar: "🎙️ Me presento: quién soy, a qué me dedico y qué quiero que hagas" }
  );
  if (ultimoResultado.estado !== "hecho" || !ultimoResultado.texto) return;
  const ficha = String(ultimoResultado.texto).slice(0, 9000);
  const vacios = (ficha.match(/No has (mencionado|indicado|explicado)|Todavía no has/gi) || []).length;
  if (vacios >= 3 || texto.split(/\s+/).length < 40) {
    // Como una persona: con tan poco, no da por sabido nada; pregunta lo que falta
    const q = pintarMensaje("**Me falta bastante para hacer bien mi trabajo.** ¿Me cuentas un poco más? Sobre todo **qué tareas concretas quieres que haga** y **con qué programas o webs**. Puedes hablarme otra vez o escribírmelo aquí abajo.", "agente");
    botonesEn(q, [
      ["🎙️ Te cuento más", "principal", () => presentacionHablada(despuesOrdenador)],
      ["Guárdalo así de momento", "sec", () => guardarContexto(ficha, despuesOrdenador)],
    ]);
    $("entrada").placeholder = "Ej.: quiero que me ordenes el correo, pases las facturas a la hoja de gastos y prepares los posts de LinkedIn…";
    return;
  }
  const p = pintarMensaje("**¿Me lo guardo como el contexto de tu empresa?** Lo tendré presente en todo lo que haga. Lo puedes editar cuando quieras en «Lo que me has enseñado».", "agente");
  botonesEn(p, [
    ["Sí, guárdalo", "principal", () => guardarContexto(ficha, despuesOrdenador)],
    ["No, gracias", "sec", () => pintarMensaje("Vale, no guardo nada.", "agente")],
  ]);
}


// 🤝 Ordenador compartido: el operador no le quita el ratón a una persona
try { $("opCompartir").checked = localStorage.getItem("youai_compartir") !== "no"; } catch {}
api.compartir($("opCompartir").checked);
$("opCompartir").onchange = () => { api.compartir($("opCompartir").checked); try { localStorage.setItem("youai_compartir", $("opCompartir").checked ? "si" : "no"); } catch {} };
let avisoEspera = null;
api.alEsperar((v) => {
  if (avisoEspera) { avisoEspera.remove(); avisoEspera=null; }
  if (v) avisoEspera = pintarMensaje(v==="bloqueado" ? "⏸️ Sesión bloqueada. Retomaré la tarea cuando se desbloquee." : "✋ **Estás usando el ordenador.** No te quito el ratón: en cuanto lo sueltes unos segundos, sigo yo.", "agente");

});


// ═══════════════════════════════════════════════════════════════════════════
// 📚 ESTUDIAR TUS PROGRAMAS: antes de tocar nada, como un empleado nuevo responsable,
// busca en internet el manual, la ayuda oficial y cursos de cada programa que usas y se hace una guía.
// Solo investiga: no hace NINGUNA acción en el ordenador. Hasta que le enseñes, en tus programas solo mira.
// ═══════════════════════════════════════════════════════════════════════════
const GENERICOS = /^(Chrome|Edge|Firefox|Safari|Brave|Arc|Opera|Vivaldi|WhatsApp|WhatsApp Web|Teams|Slack|Dropbox|Google Drive|OneDrive|Tu banca online)$/;
async function estudiarProgramas(r) {
  const candidatos = [
    ...r.programas.filter((p) => (p.ahora || p.ultimo) && !GENERICOS.test(p.nombre)).map((p) => p.nombre),
    ...(r.webs || []).filter((w) => !GENERICOS.test(w.nombre)).map((w) => w.nombre),
  ];
  const programas = [...new Set(candidatos)].slice(0, 6);
  if (!programas.length) { pintarMensaje("No he encontrado programas de trabajo que estudiar. Dime cuál usas y lo busco.", "agente"); return; }
  await hacerTarea(
    `Vas a estudiar cómo funcionan los programas de trabajo del usuario, como un empleado nuevo que se lee los manuales el primer día: ${programas.join(", ")}.\n\n` +
    `USA SOLO buscar_web y leer_url. NO hagas ninguna acción en el ordenador (ni abras programas, ni hagas clic, ni escribas).\n\n` +
    `Para cada programa: busca su manual o ayuda oficial y algún tutorial o curso (en español si existe) y escribe una guía práctica y corta: para qué sirve; sus menús o secciones principales; cómo se hacen paso a paso las 3-5 tareas más habituales en una oficina (p. ej. registrar una factura, dar de alta un cliente, sacar un informe); atajos de teclado útiles; errores típicos que hay que evitar. Al final de cada programa pon las fuentes (enlaces). Titula el resultado «📚 Cómo funcionan tus programas».`,
    [], { mostrar: `📚 Estudia cómo funcionan: ${programas.join(", ")} (solo investigar, sin tocar nada)` }
  );
  if (ultimoResultado.estado !== "hecho" || !ultimoResultado.texto) return;
  const guia = String(ultimoResultado.texto).slice(0, 10000);
  const m = pintarMensaje("**¿Me guardo estas guías?** Me sirven para entender tus programas. Aun así, **no haré nada en ellos hasta que me lo enseñes** con «Enséñame» o me des tu OK.", "agente");
  botonesEn(m, [
    ["Sí, guárdalas", "principal", async () => {
      try {
        const ya = tareas.find((t) => t.nombre.startsWith("📚"));
        await apiTareas("guardar", { id: ya?.id, nombre: "📚 Cómo funcionan tus programas", instrucciones: guia, programas });
        await cargarTareas();
        pintarMensaje("📚 Guardado. Ya me he estudiado tus programas. Cuando quieras, enséñame tu primera tarea con **● Enséñame**.", "agente");
      } catch (e) { pintarMensaje(`No he podido guardarlo: ${e.message}`, "agente error"); }
    }],
    ["No, gracias", "sec", () => pintarMensaje("Vale, no guardo nada.", "agente")],
  ]);
}


// ═══════════════════════════════════════════════════════════════════════════
// 📎 PÁSALE CURSOS Y MANUALES: le das PDF, Word o enlaces (manual del programa, un curso,
// vuestros procedimientos) y se los estudia como un empleado nuevo. Solo lee: no toca nada.
// ═══════════════════════════════════════════════════════════════════════════
async function pasarCursos() {
  if (!$("parar").hidden || opOcupado) return;
  const m = pintarMensaje("📎 **Pásame lo que quieras que me estudie:** el manual de tu programa, un curso, vuestros procedimientos internos… En PDF, Word o texto. También vale un **enlace** a una web o a un curso en línea.", "agente");
  const enlaces = document.createElement("textarea");
  enlaces.rows = 2; enlaces.className = "recon-enlaces";
  enlaces.placeholder = "(Opcional) Pega aquí enlaces, uno por línea: https://…";
  m.appendChild(enlaces);
  let archivos = [];
  const lista = textoNodo("p", "", "recon-carpetas");
  m.appendChild(lista);
  botonesEn(m, [
    ["Elegir archivos", "sec", async () => {
      archivos = await api.elegirDocumentos();
      lista.textContent = archivos.length ? "📄 " + archivos.map((f) => f.split(/[\\/]/).pop()).join(" · ") : "";
      estudiar.disabled = false;
    }],
  ]);
  const fila = document.createElement("div"); fila.className = "demo-botones";
  const estudiar = textoNodo("button", "Estúdiatelo", "principal"); estudiar.type = "button";
  fila.appendChild(estudiar); m.appendChild(fila);
  estudiar.onclick = async () => {
    const urls = enlaces.value.split(/\s+/).filter((u) => /^https?:\/\//.test(u)).slice(0, 8);
    if (!archivos.length && !urls.length) { enlaces.focus(); return; }
    estudiar.disabled = true; enlaces.disabled = true;
    const fuentes = [
      ...archivos.map((f) => `- Archivo: ${f} (léelo entero con leer_archivo; si dice «sigue», continúa con desde=… hasta el final, como mucho 8 trozos)`),
      ...urls.map((u) => `- Enlace: ${u} (léelo con leer_url)`),
    ].join("\n");
    await hacerTarea(
      `El usuario te pasa material de formación para que aprendas, como a un empleado nuevo:\n${fuentes}\n\n` +
      `NO hagas ninguna acción en el ordenador más allá de LEER (leer_archivo, leer_url, buscar_web si necesitas aclarar algo). Estúdiatelo y escribe tus apuntes: título del curso o manual; qué programa o proceso enseña; los procedimientos paso a paso que explica (los más útiles para una oficina primero); reglas, plazos y advertencias importantes; y qué partes no has entendido o faltan. Escribe con tus palabras, ordenado, sin copiar párrafos enteros. Titula «📚 Apuntes: <tema>».`,
      [], { mostrar: `📎 Estúdiate esto: ${[...archivos.map((f) => f.split(/[\\/]/).pop()), ...urls].join(", ")}` }
    );
    if (ultimoResultado.estado !== "hecho" || !ultimoResultado.texto) return;
    const apuntes = String(ultimoResultado.texto).slice(0, 10000);
    const tema = (apuntes.match(/📚\s*Apuntes:\s*([^\n*]+)/) || [])[1]?.trim().slice(0, 60) || (archivos[0]?.split(/[\\/]/).pop() || "curso").replace(/\.[a-z]+$/i, "").slice(0, 60);
    const g = pintarMensaje(`**¿Me guardo estos apuntes?** Los usaré cuando haga tareas de «${tema}». Igual que con todo: en tus programas no cambio nada hasta que me lo enseñes o me des tu OK.`, "agente");
    botonesEn(g, [
      ["Sí, guárdalos", "principal", async () => {
        try {
          await apiTareas("guardar", { nombre: `📚 Apuntes: ${tema}`.slice(0, 80), instrucciones: apuntes });
          await cargarTareas();
          pintarMensaje("📚 Guardado en «Lo que me has enseñado».", "agente");
        } catch (e) { pintarMensaje(`No he podido guardarlo: ${e.message}`, "agente error"); }
      }],
      ["No, gracias", "sec", () => pintarMensaje("Vale, no guardo nada.", "agente")],
    ]);
  };
}


async function guardarContexto(ficha, despuesOrdenador) {
  try {
    const ya = tareas.find((t) => t.nombre.startsWith("📌 Contexto"));
    const instrucciones = ya ? `${ya.instrucciones}\n\n— Lo que me contó hablando —\n${ficha}`.slice(-10000) : ficha;
    await apiTareas("guardar", { id: ya?.id, nombre: "📌 Contexto de mi empresa", instrucciones });
    await cargarTareas();
    const m = pintarMensaje("📌 Guardado. Lo tendré presente en todo lo que haga." + (despuesOrdenador ? " Ahora, si quieres, conozco tu ordenador para ver con qué programas trabajas." : ""), "agente");
    if (despuesOrdenador) botonesEn(m, [["🔎 Conoce mi ordenador", "principal", () => conocerOrdenador()]]);
  } catch (e) { pintarMensaje(`No he podido guardarlo: ${e.message}`, "agente error"); }
}


// 🧹 EMPEZAR DE CERO: borra lo aprendido (servidor) y lo local, y se vuelve a presentar
$("opReset").onclick = async () => {
  if (!confirm("¿Borrar TODO lo que sabe el operador (tareas aprendidas, contexto de tu empresa, apuntes, reglas, historial y observación) y empezar de cero?\n\nNo se puede deshacer.")) return;
  $("opReset").disabled = true; $("opReset").textContent = "Borrando…";
  try {
    const lista = (await apiTareas("listar")).tareas || [];
    for (const t of lista) await apiTareas("borrar", { id: t.id }).catch(() => {});
  } catch {}
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("youai_")) localStorage.removeItem(k);
  } catch {}
  await api.resetLocal(); // reinicia la app
};


// ⚖️ AVISO DE RESPONSABILIDAD: se acepta una vez (queda registrado en tu cuenta con fecha y versión)
const AVISO_VERSION = "2026-12-04";
function mostrarAviso() {
  let ok = null;
  try { ok = localStorage.getItem("youai_aviso"); } catch {}
  if (ok === AVISO_VERSION || $("chat").hidden) return false;
  $("aviso").hidden = false;
  return true;
}
$("avisoOk").onchange = () => { $("avisoAceptar").disabled = !$("avisoOk").checked; };
$("avisoCondiciones").onclick = (e) => { e.preventDefault(); api.abrirExterno("https://youaioperator.com/terms"); };
$("avisoAceptar").onclick = async () => {
  try { localStorage.setItem("youai_aviso", AVISO_VERSION); } catch {}
  $("aviso").hidden = true;
  apiBuzon("aviso", { version: AVISO_VERSION, equipo: CFG.plataforma }).catch(() => {});
  let visto = null;
  try { visto = localStorage.getItem(RECON_CLAVE); } catch {}
  if (!visto && $("parar").hidden) presentarse();
};


// ⏯️ TAREA A MEDIAS: si se cortó (límite, pago o red), al volver se retoma en la MISMA conversación,
// con todo lo que ya había hecho, en vez de empezar de cero.
async function retomarPendiente(forzar = false) {
  let p = null;
  try { p = JSON.parse(localStorage.getItem("youai_pendiente") || "null"); } catch {}
  if (!p?.convId) return false;
  if (!forzar && Date.now() - p.cuando > 3 * 86400000) { try { localStorage.removeItem("youai_pendiente"); } catch {} return false; }
  const m = pintarMensaje(`⏯️ **Tenía una tarea a medias${p.tarea ? `: «${p.tarea}»` : ""}.** Se cortó antes de terminar. ¿Sigo justo donde lo dejé?`, "agente");
  botonesEn(m, [
    ["Sí, sigue donde lo dejaste", "principal", async () => {
      try { localStorage.removeItem("youai_pendiente"); } catch {}
      await abrirConversacion(p.convId);
      await hacerTarea("Se cortó la tarea a medias. Sigue EXACTAMENTE donde lo dejaste: revisa lo que ya hiciste en esta conversación y NO repitas pasos ya hechos.", [], { mostrar: "⏯️ Sigue donde lo dejaste" });
    }],
    ["No, déjalo", "sec", () => { try { localStorage.removeItem("youai_pendiente"); } catch {} }],
  ]);
  return true;
}
// Si escribes «sigue» en una conversación nueva y hay algo a medias, se retoma la de verdad
const _enviarOriginal = $("enviar").onclick;
$("enviar").onclick = async () => {
  const t = $("entrada").value.trim().toLowerCase();
  if (/^(sigue|continúa|continua|sigue donde lo dejaste)\.?$/.test(t) && historial.length === 0) {
    let p = null; try { p = JSON.parse(localStorage.getItem("youai_pendiente") || "null"); } catch {}
    if (p?.convId) {
      $("entrada").value = "";
      try { localStorage.removeItem("youai_pendiente"); } catch {}
      await abrirConversacion(p.convId);
      await hacerTarea("Se cortó la tarea a medias. Sigue EXACTAMENTE donde lo dejaste: revisa lo que ya hiciste en esta conversación y NO repitas pasos ya hechos.", [], { mostrar: "⏯️ Sigue donde lo dejaste" });
      return;
    }
  }
  return _enviarOriginal();
};
setTimeout(() => { if (!$("chat").hidden && $("aviso").hidden) retomarPendiente(); }, 4500);


// ═══════════════════════════════════════════════════════════════════════════
// ⚡ MODO DIRECTO (tipo «Skydive»): das una orden y la hace YA en el programa que estabas usando.
// Una orden → lee la ventana (accesibilidad) + captura → UNA llamada (agenteOrden) → todas las acciones seguidas.
// Mismos guardarraíles que el agente: lo de riesgo se confirma y lo bloqueado no se hace.
// ═══════════════════════════════════════════════════════════════════════════
let modoDirecto = false;
let ordenEnMarcha = false;
const historialDirecto = [];
function pintarDirecto() {
  $("directo").classList.toggle("activo", modoDirecto);
  $("entrada").placeholder = modoDirecto ? "⚡ Di o escribe una orden: «pon 125 en la base», «guarda»…" : "¿Qué quieres que haga en tu ordenador?";
}
$("directo").onclick = () => {
  modoDirecto = !modoDirecto;
  pintarDirecto();
  pintarMensaje(modoDirecto
    ? "⚡ **Modo directo activado.** Ten delante el programa en el que quieres trabajar, pulsa 🎙️ y da la orden (o escríbela). La hago al momento en ese programa."
    : "Modo directo desactivado.", "agente");
};
async function ordenDirecta(orden) {
  if (ordenEnMarcha) { pintarMensaje("Un momento, sigo con la orden anterior.", "agente"); return; }
  ordenEnMarcha = true;
  parado = false;
  await api.parar?.(false).catch(() => {});
  $("enviar").hidden = true; $("parar").hidden = false;
  entrarMini();
  grupoPasos = null;
  const t0 = performance.now();
  pintarMensaje(orden, "usuario");
  const hechas = [];
  try {
    // El programa que estabas usando antes de venir a la app pasa a ser el de trabajo (y se pone delante)
    const ant = await api.directoAnterior?.();
    if (ant?.pid) await api.accion("activar_ventana", { id: ant.pid * 100 }, {});
    const url = CFG.endpoint.replace(/agenteNavegadorPaso$/, "agenteOrden");
    for (let ronda = 0; ronda < 3; ronda++) {
      const tLeer = performance.now();
      const lv = await api.accion("leer_ventana", {}, {});
      let imagen = null;
      try { imagen = (await api.accion("ver_pantalla", { silencioso: true }, {})).imagen || null; } catch {}
      const tPensar = performance.now();
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${await tokenValido()}` },
        body: JSON.stringify({
          orden: ronda ? `${orden}\n\n(Ya hecho de esta orden: ${hechas.join("; ")}. Haz SOLO lo que falte.)` : orden,
          ventana: String(lv?.salida || ""), imagen, historial: historialDirecto.slice(-6), so: CFG.plataforma === "win32" ? "windows" : "mac",
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
      console.info(`⚡ ronda ${ronda}: ver ${Math.round(tPensar - tLeer)} ms · pensar ${Math.round(performance.now() - tPensar)} ms · ${d.acciones?.length || 0} acciones`);
      if (d.texto) { pintarMensaje(d.texto, "agente"); hechas.push(`respondido: ${d.texto}`); break; }
      if (d.dice) pintarPaso(`⚡ ${d.dice}`);
      for (const ac of d.acciones || []) {
        if (parado) throw new Error("parado por ti");
        let res = await api.accion(ac.nombre, ac.args || {}, {});
        if (res?.confirmar) {
          if (!(await confirmarAccion(res.confirmar))) { hechas.push(`NO permitido por el usuario: ${res.confirmar}`); throw new Error("vale, no lo hago"); }
          res = await api.accion(ac.nombre, ac.args || {}, { confirmado: true });
        }
        const sal = String(res?.salida || "");
        if (/^(Error|⛔|BLOQUEADO)|No existe el elemento/.test(sal)) { hechas.push(`falló ${ac.nombre}: ${sal.slice(0, 120)}`); throw new Error(sal.slice(0, 200)); }
        hechas.push(`${ac.nombre} ${JSON.stringify(ac.args || {})}`);
      }
      if (!d.seguir || parado) break;
    }
    if (parado) throw new Error("parado por ti");
    pintarPaso(`✔️ Hecho en ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  } catch (e) {
    pintarMensaje(`No he podido: ${e.message}`, "agente error");
  } finally {
    historialDirecto.push({ orden, hecho: hechas.join("; ").slice(0, 800) || "nada" });
    ordenEnMarcha = false;
    $("enviar").hidden = false; $("parar").hidden = true;
    salirMini(true);
  }
}
// En modo directo, «Enviar» da la orden en vez de lanzar una tarea
const _enviarAntesDirecto = $("enviar").onclick;
$("enviar").onclick = async () => {
  const t = $("entrada").value.trim();
  if (modoDirecto && t) {
    $("entrada").value = "";
    $("entrada").style.height = "auto";
    return ordenDirecta(t);
  }
  return _enviarAntesDirecto();
};
pintarDirecto();
