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
const PROGRAMA_PROHIBIDO = /(^|[\\/])(cmd|powershell|pwsh|wt|bash|wsl|regedit|mmc|gpedit|taskschd|diskpart|format|reg|sc|net|netsh|bcdedit)(\.exe|\.msc)?$|\.(bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|reg|scr|hta|lnk)$/i;

let ejecutor = null;
const VISION = new Set(["leer_ventana", "abrir_programa", "activar_ventana", "clic_posicion", "teclear"]);
let ultima = { ventana: "", refs: new Map() };

const { PuenteNavegador } = require("./puente-navegador");
const { NOMBRES_ARCHIVOS, ejecutarArchivo } = require("./archivos");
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
function riesgo(nombre, a) {
  const ventana = ultima.ventana || "";
  const info = a?.ref != null ? ultima.refs.get(Number(a.ref)) : null;
  const tocaVentana = ["clic", "doble_clic", "escribir", "pulsar_tecla", "clic_posicion", "teclear"].includes(nombre);
  if (tocaVentana && VENTANA_BANCA.test(ventana)) return { nivel: "bloqueado", motivo: `la ventana «${corto(ventana)}» es de banca o pagos` };

  if (nombre === "abrir_programa") {
    const n = String(a?.nombre || "").trim();
    if (PROGRAMA_PROHIBIDO.test(n)) return { nivel: "bloqueado", motivo: `no se abren consolas ni scripts («${corto(n)}»)` };
    if (VENTANA_BANCA.test(n)) return { nivel: "bloqueado", motivo: "es una web de banca o pagos" };
  }
  if (nombre === "escribir" && info && (info.password || CAMPO_TARJETA.test(info.nombre))) {
    return { nivel: "bloqueado", motivo: "es un campo de contraseña, tarjeta o cuenta bancaria" };
  }
  if ((nombre === "clic" || nombre === "doble_clic") && info) {
    if (TEXTO_PAGO.test(info.nombre)) return { nivel: "bloqueado", motivo: `el botón «${corto(info.nombre)}» es de pago o compra` };
    if (TEXTO_DESTRUCTIVO.test(info.nombre)) return { nivel: "confirmar", motivo: `pulsar «${corto(info.nombre)}» en «${corto(ventana)}» (borra, firma o publica)` };
    if (TEXTO_ENVIO.test(info.nombre)) return { nivel: "confirmar", motivo: `pulsar «${corto(info.nombre)}» en «${corto(ventana)}» (envía o registra algo)` };
  }
  // Clic por posición: no hay nombre de Windows, así que se revisa lo que la IA dice que es el elemento
  if (nombre === "clic_posicion") {
    const el = String(a?.elemento || "");
    if (!el.trim()) return { nivel: "confirmar", motivo: `pulsar en (${a?.x}, ${a?.y}) de «${corto(ventana)}» sin saber qué es` };
    if (TEXTO_PAGO.test(el)) return { nivel: "bloqueado", motivo: `«${corto(el)}» es de pago o compra` };
    if (TEXTO_DESTRUCTIVO.test(el)) return { nivel: "confirmar", motivo: `pulsar «${corto(el)}» en «${corto(ventana)}» (borra, firma o publica)` };
    if (TEXTO_ENVIO.test(el)) return { nivel: "confirmar", motivo: `pulsar «${corto(el)}» en «${corto(ventana)}» (envía o registra algo)` };
  }
  if (nombre === "teclear" && CAMPO_TARJETA.test(String(a?.campo || ""))) {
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
  clic_posicion: (a) => `${a.doble ? "Doble clic" : "Clic"} en «${corto(a.elemento || `(${a.x}, ${a.y})`, 50)}»`,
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
  if (!DESCRIPCION[nombre]) return { pasos: [], salida: `Herramienta desconocida en el escritorio: ${nombre}` };
  if (!ejecutor) return noWindows();

  const r = riesgo(nombre, a);
  if (r.nivel === "bloqueado") return bloqueado(r.motivo);
  if (r.nivel === "confirmar" && !opciones.confirmado) return { pasos: [], confirmar: r.motivo };

  const pasos = [DESCRIPCION[nombre](a)];
  try {
    const res = await ejecutor.enviar(nombre, a);
    if (nombre === "leer_ventana") {
      ultima = { ventana: res.ventana || "", refs: new Map((res.refs || []).map((x) => [Number(x.ref), x])) };
    }
    // 👁️ Visión en cada lectura: junto al texto de la ventana, el agente VE su captura
    // (imprescindible con programas internos que no exponen sus botones)
    let imagen = res.imagen;
    if (!imagen && VISION.has(nombre)) {
      try { imagen = (await ejecutor.enviar("ver_pantalla", { silencioso: true }, 20000)).imagen; } catch {}
    }
    return { pasos, salida: String(res.salida || "Hecho.") + (imagen && nombre !== "ver_pantalla" ? "\n(Captura de la ventana adjunta a continuación.)" : ""), imagen };
  } catch (e) {
    const msg = String(e?.message || e);
    if (/^BLOQUEADO/.test(msg)) return { pasos: [`⛔ ${msg}`], salida: msg };
    pasos.push(`⚠️ ${corto(msg, 120)}`);
    return { pasos, salida: `Error: ${msg}` };
  }
}

function cerrar() { ejecutor?.cerrar(); puente?.cerrar(); }

// 🎓 Modo "Enséñame": una muestra de lo que el usuario tiene delante (ventana, campo con el foco, captura opcional)
async function muestraGrabacion(conImagen) {
  if (!ejecutor) return null;
  try { return await ejecutor.enviar("muestra", { imagen: !!conImagen }, 20000); } catch { return null; }
}

module.exports = { iniciar, iniciarPuente, navegadorConectado, finTarea, ejecutarAccion, cerrar, riesgo, muestraGrabacion };
