// ═══════════════════════════════════════════════════════════════════════════
// DropRAG Desktop — ACCIONES en el ordenador + GUARDARRAÍLES
// Mismo contrato que acciones.js de la extensión: devuelve { pasos, salida, confirmar? }
// Los guardarraíles están en código: no dependen de que el modelo obedezca.
// ═══════════════════════════════════════════════════════════════════════════
const { EjecutorWindows } = require("./windows");
const { EjecutorMac } = require("./mac");

const TEXTO_PAGO = /\b(pagar|pago|paga|comprar|compra ya|finalizar (la )?compra|tramitar pedido|realizar pedido|confirmar (el )?pedido|checkout|pay now|buy now|place order|transferir|transferencia|bizum|donar)\b/i;
const TEXTO_DESTRUCTIVO = /\b(eliminar|borrar|suprimir|delete|remove|vaciar|desinstalar|formatear|firmar|firma electr[oó]nica|publicar|dar de baja)\b/i;
const TEXTO_ENVIO = /\b(enviar|env[ií]a|send|mandar|responder|reply|reenviar|forward|compartir|share|registrar|presentar|tramitar|solicitar|submit)\b/i;
const VENTANA_BANCA = /\b(bbva|caixabank|santander|bankinter|sabadell|ing direct|openbank|ibercaja|unicaja|kutxabank|abanca|cajamar|ruralvia|paypal|redsys|bizum|banca (online|electr[oó]nica|digital))\b/i;
const CAMPO_TARJETA = /\b(tarjeta|card|cvv|cvc|iban|n[uú]mero de cuenta|contrase[ñn]a|password|pin)\b/i;
// El agente no abre consolas ni ejecuta scripts: podría hacer cualquier cosa sin pasar por los guardarraíles
const PROGRAMA_PROHIBIDO = /(^|[\\/])(cmd|powershell|pwsh|wt|bash|wsl|regedit|mmc|gpedit|taskschd|diskpart|format|reg|sc|net|netsh|bcdedit)(\.exe|\.msc)?$|\.(bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|reg|scr|hta)$/i; // los accesos directos (.lnk) se permiten: uia.ps1 comprueba a qué apuntan

let ejecutor = null;
const {localizar} = require("./controles");
let controles = [];
const VISION = new Set(["leer_ventana", "abrir_programa", "activar_ventana", "clic_posicion", "teclear"]);
let ultima = { ventana: "", refs: new Map(), marcas: new Map() };
// Lee las marcas «M12 tipo «texto»» de una captura para saber QUÉ se pulsa de verdad (seguridad)
function guardarMarcas(txt) {
  const m = new Map();
  for (const l of String(txt || "").split("\n")) {
    const r = l.match(/^M(\d+) (\S+) «([^»]*)»/);
    if (r) m.set(Number(r[1]), { tipo: r[2], texto: r[3] });
  }
  ultima = { ...ultima, marcas: m };
}
// Captura silenciosa tras una acción: imagen + lista de marcas
async function captura() {
  try {
    const r = await ejecutor.enviar("ver_pantalla", { silencioso: true }, 25000);
    guardarMarcas(r.marcas);
    const m = String(r.salida || "").match(/«([^»]+)»/);
    if (m) ultima = { ...ultima, ventana: m[1] };
    // Si nada ha cambiado no se manda imagen: solo el aviso (más rápido y más barato)
    if (!r.imagen) return { imagen: undefined, marcas: "\n" + String(r.salida || "") };
    // Si solo cambió una parte, llega el recorte con su explicación
    return { imagen: r.imagen, marcas: /^Solo ha cambiado/.test(String(r.salida || "")) ? "\n" + r.salida : r.marcas || "" };
  } catch { return { imagen: undefined, marcas: "" }; }
}

const { PuenteNavegador } = require("./puente-navegador");
const { NOMBRES_ARCHIVOS, ejecutarArchivo, rutaDeRed } = require("./archivos");
let puente = null;

// Herramientas web_* del agente → acciones de la extensión de Chrome
const WEB = new Set(["leer_pagina", "clic", "escribir", "pegar_tabla", "pulsar_tecla", "desplazar", "navegar", "nueva_pestana", "listar_pestanas", "cambiar_pestana"]);

function iniciarPuente(cuenta) {
  puente = new PuenteNavegador(cuenta);
  puente.iniciar();
  return puente;
}
function navegadorConectado() { return !!puente?.conectado; }
function finTarea() { puente?.fin(); }

function iniciar(propiaVentana) {
  if (process.platform === "win32") {
    ejecutor = new EjecutorWindows(propiaVentana);
    ejecutor.iniciar().catch((e) => console.error(e));
  } else if (process.platform === "darwin") {
    ejecutor = new EjecutorMac(process.pid);
  }
}

function noWindows() {
  return {
    pasos: ["⚠️ Sistema no compatible"],
    salida: "Este ordenador no es Windows ni Mac. DropRAG Desktop solo puede controlar programas en Windows y Mac. Díselo al usuario y no lo intentes más.",
  };
}

function bloqueado(motivo) {
  return {
    pasos: [`⛔ Bloqueado: ${motivo}`],
    salida: `BLOQUEADO POR SEGURIDAD: ${motivo}. Pagos, banca, contraseñas, tarjetas, consolas y scripts los hace el usuario. Díselo y continúa con lo demás.`,
  };
}

const corto = (s, n = 60) => (String(s || "").length > n ? String(s).slice(0, n) + "…" : String(s || ""));

// Revisa la acción ANTES de hacerla: { nivel: "ok" | "confirmar" | "bloqueado", motivo }
// En programas de contabilidad o gestión (no navegadores) «pago», «transferencia», «cobro» o «número de cuenta»
// son DATOS que se apuntan (forma de pago, cuenta contable 628…), no dinero que se mueve: ahí solo se frenan
// los verbos de pagar de verdad. En el navegador (bancos, tiendas) se mantiene el freno completo.
const NAVEGADOR = /chrome|edge|firefox|safari|brave|opera|vivaldi|navegador|browser/i;
const PAGO_REAL = /^\s*(pagar|pagar ahora|realizar (el )?pago|confirmar (el )?pago|efectuar (el )?pago|comprar|finalizar (la )?compra|enviar (la )?transferencia|ordenar (la )?transferencia|firmar (la )?(orden|remesa))\b/i;
const CAMPO_SECRETO = /\b(tarjeta|card|cvv|cvc|iban|contrase[ñn]a|password|pin)\b/i;
function riesgo(nombre, a) {
  const ventana = ultima.ventana || "";
  const enGestion = !!ventana && !NAVEGADOR.test(ventana) && !VENTANA_BANCA.test(ventana);
  const info = a?.ref != null ? ultima.refs.get(Number(a.ref)) : null;
  const esPago = (t) => (enGestion ? PAGO_REAL.test(t) : TEXTO_PAGO.test(t));
  const esCampoSecreto = (t) => (enGestion ? CAMPO_SECRETO.test(t) : CAMPO_TARJETA.test(t));
  const tocaVentana = ["clic", "doble_clic", "escribir", "pulsar_tecla", "clic_posicion", "clic_relativo", "teclear"].includes(nombre);
  if (tocaVentana && VENTANA_BANCA.test(ventana)) return { nivel: "bloqueado", motivo: `la ventana «${corto(ventana)}» es de banca o pagos` };

  if (nombre === "abrir_programa") {
    const n = String(a?.nombre || "").trim();
    if (PROGRAMA_PROHIBIDO.test(n)) return { nivel: "bloqueado", motivo: `no se abren consolas ni scripts («${corto(n)}»)` };
    if (VENTANA_BANCA.test(n)) return { nivel: "bloqueado", motivo: "es una web de banca o pagos" };
  }
  if (nombre === "escribir" && info && (info.password || esCampoSecreto(info.nombre))) {
    return { nivel: "bloqueado", motivo: "es un campo de contraseña, tarjeta o cuenta bancaria" };
  }
  if ((nombre === "clic" || nombre === "doble_clic") && info) {
    if (esPago(info.nombre)) return { nivel: "bloqueado", motivo: `el botón «${corto(info.nombre)}» es de pago o compra` };
    if (TEXTO_DESTRUCTIVO.test(info.nombre)) return { nivel: "confirmar", motivo: `pulsar «${corto(info.nombre)}» en «${corto(ventana)}» (borra, firma o publica)` };
    if (TEXTO_ENVIO.test(info.nombre)) return { nivel: "confirmar", motivo: `pulsar «${corto(info.nombre)}» en «${corto(ventana)}» (envía o registra algo)` };
  }
  // Clic por posición: no hay nombre de Windows, así que se revisa lo que la IA dice que es el elemento
  if (nombre === "clic_relativo") {
    const el = String(a?.elemento || "");
    if (el && esPago(el)) return { nivel: "bloqueado", motivo: `«${corto(el)}» es de pago o compra` };
    if (el && TEXTO_DESTRUCTIVO.test(el)) return { nivel: "confirmar", motivo: `pulsar «${corto(el)}» en «${corto(ventana)}» (borra, firma o publica)` };
  }
  if (nombre === "clic_posicion") {
    const mk = a?.marca ? ultima.marcas.get(Number(a.marca)) : null;
    if (a?.marca && mk && esPago(mk.texto)) return { nivel: "bloqueado", motivo: `«${corto(mk.texto)}» es de pago o compra` };
    if (mk && TEXTO_DESTRUCTIVO.test(mk.texto)) return { nivel: "confirmar", motivo: `pulsar «${corto(mk.texto)}» en «${corto(ventana)}» (borra, firma o publica)` };
    if (mk && TEXTO_ENVIO.test(mk.texto) ) return { nivel: "confirmar", motivo: `pulsar «${corto(mk.texto)}» en «${corto(ventana)}» (envía o registra algo)` };
    const el = String(a?.elemento || mk?.texto || "");
    if (!el.trim()) return { nivel: "confirmar", motivo: `pulsar en (${a?.x}, ${a?.y}) de «${corto(ventana)}» sin saber qué es` };
    if (esPago(el)) return { nivel: "bloqueado", motivo: `«${corto(el)}» es de pago o compra` };
    if (TEXTO_DESTRUCTIVO.test(el)) return { nivel: "confirmar", motivo: `pulsar «${corto(el)}» en «${corto(ventana)}» (borra, firma o publica)` };
    if (TEXTO_ENVIO.test(el)) return { nivel: "confirmar", motivo: `pulsar «${corto(el)}» en «${corto(ventana)}» (envía o registra algo)` };
  }
  if (nombre === "teclear" && esCampoSecreto(String(a?.campo || ""))) {
    return { nivel: "bloqueado", motivo: "es un campo de contraseña, tarjeta o cuenta bancaria" };
  }
  if (nombre === "pulsar_tecla" && /alt\s*\+\s*f4/i.test(String(a?.tecla || ""))) {
    return { nivel: "confirmar", motivo: `cerrar la ventana «${corto(ventana)}» (Alt+F4)` };
  }
  return { nivel: "ok" };
}

const DESCRIPCION = {
  listar_ventanas: () => "Mirando las ventanas abiertas",
  activar_ventana: () => "Cambiando de ventana",
  abrir_programa: (a) => `Abriendo ${corto(a.nombre, 50)}`,
  leer_ventana: () => "Leyendo la ventana",
  clic: (a) => `Clic en «${corto(ultima.refs.get(Number(a.ref))?.nombre || `[${a.ref}]`, 50)}»`,
  doble_clic: (a) => `Doble clic en «${corto(ultima.refs.get(Number(a.ref))?.nombre || `[${a.ref}]`, 50)}»`,
  escribir: (a) => `Escribiendo en «${corto(ultima.refs.get(Number(a.ref))?.nombre || `[${a.ref}]`, 40)}»`,
  pulsar_tecla: (a) => `Pulsando ${a.tecla}`,
  desplazar: (a) => `Desplazando hacia ${a.direccion}`,
  ver_pantalla: () => "Mirando la pantalla",
  ampliar_zona: () => "Mirando de cerca con la lupa",
  clic_relativo: (a) => `${a.doble ? "Doble clic" : "Clic"} en «${corto(a.elemento || "un botón de la ventana", 50)}»`,
  clic_posicion: (a) => `${a.doble ? "Doble clic" : "Clic"} en «${corto(a.elemento || ultima.marcas.get(Number(a.marca))?.texto || (a.marca ? `M${a.marca}` : `(${a.x}, ${a.y})`), 50)}»`,
  teclear: (a) => `Escribiendo en «${corto(a.campo || "el campo activo", 40)}»`,
};

async function ejecutarAccion(nombre, a = {}, opciones = {}) {
  // 🌐 Parte web: la hace la extensión de Chrome (con sus propios guardarraíles de pagos, contraseñas y envíos)
  if (nombre.startsWith("web_") && WEB.has(nombre.slice(4))) {
    if (!puente) return { pasos: [], salida: "El puente con Chrome no está activo." };
    return puente.enviar(nombre.slice(4), a, { confirmado: !!opciones.confirmado });
  }
  // 📁 Archivos y carpetas: directo, en cualquier sistema
  if (NOMBRES_ARCHIVOS.has(nombre)) return ejecutarArchivo(nombre, a, opciones);
  if (nombre === "rellenar_pantalla") return rellenarPantalla(a, opciones);
  if (nombre === "pantalla") return accionPantalla(a.accion || {}, opciones);
  if (nombre === "captura_pantalla") {
    if (!ejecutor) return noWindows();
    try {
      controles = [];
      const r = await ejecutor.enviar("ver_pantalla", { limpia: true }, 25000);
      if (Array.isArray(r.controles) && r.imagen) {
        controles = r.controles;
        const lineas=controles.map(c=>[c.origen,c.texto,c.x,c.y]);
        if (lineas.length) r.contexto = (r.contexto || "") + "\n[Controles Windows] origen, etiqueta, x, y: " + JSON.stringify(lineas);
      }
      const m = String(r.salida || "").match(/«([^»]+)»/);
      if (m) ultima = { ...ultima, ventana: m[1] };
      return { pasos: [], salida: String(r.salida || ""), imagen: r.imagen, contexto: r.contexto };
    } catch (e) { return { pasos: [], salida: `Error: ${String(e?.message || e)}` }; }
  }
  if (!DESCRIPCION[nombre]) return { pasos: [], salida: `Herramienta desconocida en el escritorio: ${nombre}` };
  if (!ejecutor) return noWindows();

  // Unidades de red (W:…) que no se ven yendo como administrador → su ruta de red real
  if (nombre === "abrir_programa" && !/[\\/]pcont\.(exe|lnk)$/i.test(String(a.nombre || "")) && /^[A-Za-z]:[\\/]/.test(String(a.nombre || ""))) a = { ...a, nombre: rutaDeRed(String(a.nombre)) };
  const r = riesgo(nombre, a);
  if (r.nivel === "bloqueado") return bloqueado(r.motivo);
  if (r.nivel === "confirmar" && !opciones.confirmado) return { pasos: [], confirmar: r.motivo };

  const pasos = [DESCRIPCION[nombre](a)];
  const marcaTexto = nombre === "clic_posicion" && a.marca ? ultima.marcas.get(Number(a.marca))?.texto || null : null;
  try {
    const res = await ejecutor.enviar(nombre, a);
    if (nombre === "leer_ventana") {
      ultima = { ...ultima, ventana: res.ventana || "", refs: new Map((res.refs || []).map((x) => [Number(x.ref), x])) };
    }
    if (nombre === "ver_pantalla") guardarMarcas(res.marcas);
    if (nombre === "ver_pantalla" || nombre === "activar_ventana" || nombre === "abrir_programa") {
      // Para saber en qué programa estamos aunque solo se haya mirado la captura
      const m = String(res.salida || "").match(/«([^»]+)»/);
      if (m) ultima = { ...ultima, ventana: m[1] };
    }
    // 👁️ Visión en cada lectura: junto al texto de la ventana, el agente VE su captura
    // (imprescindible con programas internos que no exponen sus botones)
    let imagen = res.imagen, marcas = "";
    if (!imagen && VISION.has(nombre) && !opciones.sinCaptura) ({ imagen, marcas } = await captura());
    const nota = nombre === "ver_pantalla" ? "" : imagen ? (/^\nSolo ha cambiado/.test(marcas) ? marcas : "\n(Captura de la ventana adjunta a continuación.)" + marcas) : marcas;
    return { pasos, salida: String(res.salida || "Hecho.") + nota, imagen, marcaTexto, ventana: ultima.ventana };
  } catch (e) {
    const msg = String(e?.message || e);
    if (/^BLOQUEADO/.test(msg)) return { pasos: [`⛔ ${msg}`], salida: msg };
    pasos.push(`⚠️ ${corto(msg, 120)}`);
    return { pasos, salida: `Error: ${msg}` };
  }
}

// 🖥️ Acciones de la herramienta «computer» (uso de ordenador nativo): se traducen a las nuestras,
// con los mismos frenos de seguridad (se mira QUÉ hay en el punto antes de pulsar)
const TECLAS_CUA = { CTRL: "Ctrl", CONTROL: "Ctrl", CMD: "Ctrl", META: "Ctrl", SUPER: "Ctrl", ALT: "Alt", OPTION: "Alt", SHIFT: "Shift",
  ENTER: "Enter", RETURN: "Enter", ESC: "Escape", ESCAPE: "Escape", TAB: "Tab", BACKSPACE: "Backspace", DELETE: "Supr", DEL: "Supr",
  SPACE: "Space", ARROWUP: "Up", UP: "Up", ARROWDOWN: "Down", DOWN: "Down", ARROWLEFT: "Left", LEFT: "Left", ARROWRIGHT: "Right", RIGHT: "Right",
  HOME: "Home", END: "End", PAGEUP: "PageUp", PAGEDOWN: "PageDown", INSERT: "Insert" };
async function nombreEnPunto(x, y) {
  try { const r = await ejecutor.enviar("info_punto", { x, y }, 8000); return { nombre: String(r.nombre || ""), password: !!r.password }; }
  catch { return { nombre: "", password: false }; }
}
async function accionPantalla(acc, opciones = {}) {
  if (!ejecutor) return noWindows();
  const t = String(acc?.type || "");
  const op = { ...opciones, sinCaptura: true };
  let punto;
  if (process.platform==="win32" && ["move","click","double_click"].includes(t)) {
    if (acc.etiquetaExacta) {
      const hits = controles.filter(c=>c.texto===acc.etiquetaExacta);
      const nativos = hits.filter(c=>c.origen==="menu");
      const opciones = nativos.length ? nativos : hits;
      if (opciones.length!==1) return {pasos:[],salida:"Error: menú ausente o ambiguo."};
      acc={...acc,x:opciones[0].x,y:opciones[0].y,element:acc.etiquetaExacta};
    }
    if (!Number.isFinite(acc.x) || !Number.isFinite(acc.y)) return {pasos:[],salida:"Error: coordenadas inválidas."};
    punto=localizar(controles,acc);
    if (punto.error) return {pasos:[],salida:"Error: "+punto.error};
    acc={...acc,x:punto.x,y:punto.y};
  }
  if (t === "move") {
    if (!Number.isFinite(acc.x) || !Number.isFinite(acc.y)) return {pasos:[],salida:"Error: faltan coordenadas del puntero."};
    try {
      const r=await ejecutor.enviar("mover_puntero",{x:acc.x,y:acc.y});
      return {pasos:["Moviendo el puntero sin pulsar"],salida:r.salida,origen:punto?.origen};
    } catch (e) {return {pasos:[],salida:"Error: " + e.message};}
  }
  if (t === "screenshot") return { pasos: [], salida: "Hecho." };
  if (t === "wait") { await new Promise((ok) => setTimeout(ok, 1200)); return { pasos: ["Esperando"], salida: "Hecho." }; }
  if (t === "click" || t === "double_click") {
    const x = Number(acc.x), y = Number(acc.y);
    // Programas antiguos (Aplifisa): leerlos por dentro los cuelga o los rompe («Acceso a memoria fallido»): solo la imagen
    const viejo = /aplifisa|contabilidad|gesti[oó]n fiscal|pcont|contcs|traspaso de datos|importaci[oó]n de (libro|apuntes)/i.test(String(ultima?.ventana || ""));
    const info = viejo ? { nombre: "", password: false } : await nombreEnPunto(x, y);
    const elemento = [info.nombre,punto?.texto,acc.element].filter(Boolean).join(" · ") || "un punto de la pantalla";
    const resultado = await ejecutarAccion("clic_posicion", {x,y,doble:t==="double_click",derecho:acc.button==="right",elemento},op);
    return {...resultado,origen:punto?.origen};
  }
  if (t === "type") return ejecutarAccion("teclear", { texto: String(acc.text ?? ""), campo: "" }, op);
  if (t === "keypress") {
    const teclas = (Array.isArray(acc.keys) ? acc.keys : [acc.keys]).filter(Boolean).map((k) => TECLAS_CUA[String(k).toUpperCase()] || String(k));
    return ejecutarAccion("pulsar_tecla", { tecla: teclas.join("+") }, op);
  }
  if (t === "scroll") return ejecutarAccion("desplazar", { direccion: Number(acc.scroll_y) < 0 ? "arriba" : "abajo" }, op);
  return { pasos: [], salida: `La acción «${t}» no se puede hacer en este ordenador; usa clic, teclado o desplazar.` };
}

// ⚡ Rellenar de corrido: varios clics, textos y teclas sobre la MISMA captura, sin volver a mirar entre medias.
// Una persona ve el formulario y lo rellena seguido; aquí igual. Al final, una sola captura para comprobar.
async function rellenarPantalla(a = {}, opciones = {}) {
  if (!ejecutor) return noWindows();
  const lista = (Array.isArray(a.pasos) ? a.pasos : []).slice(0, 60);
  if (!lista.length) return { pasos: [], salida: "No hay pasos que hacer." };
  const traducir = (p) => {
    const t = String(p?.tipo || "");
    if (t === "clic" || t === "doble_clic") return ["clic_posicion", { x: Number(p.x), y: Number(p.y), marca: p.marca ? Number(p.marca) : undefined, elemento: String(p.elemento || ""), doble: t === "doble_clic", derecho: false }];
    if (t === "escribir") return ["teclear", { texto: String(p.texto ?? ""), campo: String(p.elemento || "") }];
    if (t === "tecla") return ["pulsar_tecla", { tecla: String(p.tecla || "") }];
    if (t === "esperar") return ["esperar", { segundos: Math.min(Math.max(Number(p.segundos) || 1, 0.3), 5) }];
    return null;
  };
  // «seleccionar» (desplegables) = clic en el desplegable + escribir la opción + Enter, que funciona en casi todos
  const ordenes = lista.flatMap((p) => {
    if (String(p?.tipo) !== "seleccionar") return [traducir(p)];
    return [
      ["clic_posicion", { x: Number(p.x), y: Number(p.y), marca: p.marca ? Number(p.marca) : undefined, elemento: String(p.elemento || "desplegable"), doble: false, derecho: false }],
      ["teclear", { texto: String(p.texto ?? ""), campo: String(p.elemento || "desplegable") }],
      ["pulsar_tecla", { tecla: "Enter" }],
    ];
  });
  if (ordenes.some((o) => !o)) return { pasos: [], salida: "Algún paso tiene un tipo desconocido (usa clic, doble_clic, escribir, seleccionar, tecla o esperar)." };
  // Seguridad ANTES de empezar: si algo es de pago/banca se bloquea; si borra/envía/firma, se pide permiso para todo el lote
  const motivos = [];
  for (const [n, args] of ordenes) {
    if (n === "esperar") continue;
    const r = riesgo(n, args);
    if (r.nivel === "bloqueado") return bloqueado(r.motivo);
    if (r.nivel === "confirmar") motivos.push(r.motivo);
  }
  if (motivos.length && !opciones.confirmado) return { pasos: [], confirmar: motivos.join("; ") };
  const pasos = [`Rellenando la pantalla: ${ordenes.length} pasos seguidos`];
  const textosMarcas = lista.map((p) => (p?.marca ? ultima.marcas.get(Number(p.marca))?.texto || null : null));
  let hechos = 0;
  for (const [n, args] of ordenes) {
    try {
      if (n === "esperar") await new Promise((ok) => setTimeout(ok, args.segundos * 1000));
      else await ejecutor.enviar(n, args);
      hechos++;
    } catch (e) {
      const msg = String(e?.message || e);
      pasos.push(`⚠️ Paso ${hechos + 1}: ${corto(msg, 100)}`);
      const { imagen, marcas } = await captura();
      return { pasos, salida: `Hechos ${hechos} de ${ordenes.length} pasos; se ha parado en el paso ${hechos + 1} (${DESCRIPCION[n] ? DESCRIPCION[n](args) : n}): ${msg}\nMira la captura adjunta y sigue desde ahí.${marcas}`, imagen };
    }
  }
  const { imagen, marcas } = await captura();
  return { pasos, salida: `Hechos los ${hechos} pasos seguidos. Comprueba en la captura adjunta que todo está bien rellenado antes de guardar.${marcas}`, imagen, textosMarcas };
}

function cerrar() { ejecutor?.cerrar(); puente?.cerrar(); }

// 🎓 Modo "Enséñame": una muestra de lo que el usuario tiene delante (ventana, campo con el foco, captura opcional)
async function muestraGrabacion(conImagen) {
  if (!ejecutor) return null;
  try { return await ejecutor.enviar("muestra", { imagen: !!conImagen }, 20000); } catch { return null; }
}

// 📼 Recetas grabadas (Aplifisa): pasos fijos sin IA, directos al ejecutor de Windows
async function receta(accion, a = {}, ms = 30000) {
  if (!ejecutor) throw new Error("El ejecutor de Windows no está activo.");
  if (!/^receta_/.test(accion)) throw new Error("Solo acciones de receta.");
  return ejecutor.enviar(accion, a, ms);
}

module.exports = { iniciar, iniciarPuente, navegadorConectado, finTarea, ejecutarAccion, cerrar, riesgo, muestraGrabacion, receta };
