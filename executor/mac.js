// ═══════════════════════════════════════════════════════════════════════════
// DropRAG Desktop — ejecutor de Mac (Accesibilidad de macOS vía System Events / JXA)
// Mismo contrato que el de Windows: enviar(accion, args) → { salida, refs?, ventana? }
// Necesita el permiso de Accesibilidad (Ajustes del Sistema › Privacidad y seguridad › Accesibilidad).
// ═══════════════════════════════════════════════════════════════════════════
const { execFile } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");

// 👁️ «Ojos» nativos (Swift, API de Accesibilidad): leen la ventana entera en menos de 1 s.
// Instalado: viene compilado dentro de la app. En desarrollo: se compila solo con swiftc la primera vez.
const AX_FUENTE = path.join(__dirname, "..", "mac-ax", "main.swift");
let axListo = null;
function prepararAx() {
  if (axListo) return axListo;
  axListo = new Promise((ok) => {
    try {
      const instalado = process.resourcesPath ? path.join(process.resourcesPath, "ax", "youai-ax") : "";
      if (instalado && fs.existsSync(instalado)) return ok(instalado);
      if (!fs.existsSync(AX_FUENTE)) return ok(null);
      const dev = path.join(os.tmpdir(), `youai-ax-${Math.round(fs.statSync(AX_FUENTE).mtimeMs)}`);
      if (fs.existsSync(dev)) return ok(dev);
      execFile("swiftc", ["-O", "-o", dev, AX_FUENTE], { timeout: 300000 }, (err) => {
        if (err) console.warn("👁️ Sin ojos nativos (se usa AppleScript):", String(err.message).slice(0, 200));
        ok(err ? null : dev);
      });
    } catch { ok(null); }
  });
  return axListo;
}

// Script JXA: recibe un JSON con la orden y devuelve un JSON
const SCRIPT = String.raw`
function run(argv) {
  const a = JSON.parse(argv[0]);
  const se = Application("System Events");
  const out = (o) => JSON.stringify(o);
  const seguro = (f, defecto) => { try { const r = f(); return r == null ? defecto : r; } catch (e) { return defecto; } };
  const proc = (pid) => {
    const ps = se.processes.whose({ unixId: pid });
    if (!ps.length) throw new Error("ESE_PROGRAMA_YA_NO_ESTA");
    return ps[0];
  };
  const alFrente = (p) => { if (seguro(() => p.frontmost(), false)) return; p.frontmost = true; delay(0.2); };
  // Chrome puede exponer primero la barra del sistema en pantalla completa.
  const geometria = (p) => {
    alFrente(p);
    if (!p.frontmost()) throw new Error("La aplicación no está al frente. Activa la ventana y vuelve a mirar.");
    const nombre = p.name();
    const tit = seguro(() => p.windows[0].name(), nombre);
    const navegador = ["Google Chrome","Brave Browser","Chromium","Microsoft Edge"].includes(nombre);
    const valida = (an, al) => an >= 90 && al >= 64 && an / al < 7;
    // La primera ventana AX puede ser la barra flotante del navegador.
    // La ventana de la pestaña activa es la referencia tanto al mirar como al pulsar.
    const chrome = navegador && seguro(() => {
      const w = Application(nombre).windows[0];
      const b = w.bounds();
      return {pos:[b.x,b.y],tam:[b.width,b.height],titulo:w.activeTab.title(),
              minimizada:seguro(() => w.minimized(),false),id:seguro(() => w.id(),null)};
    },null);
    if (chrome && chrome.minimizada) throw new Error("Restaura la ventana del navegador antes de continuar.");
    if (chrome && valida(chrome.tam[0],chrome.tam[1]) && chrome.tam[1]>=180) return chrome;
    const ventanas = p.windows();
    for (let i = 0; i < ventanas.length; i++) {
      const w = ventanas[i];
      if (seguro(() => w.attributes.byName("AXMinimized").value(), false)) continue;
      const tam = seguro(() => w.size(), [0,0]);
      const titulo = seguro(() => w.name(), tit);
      if (!valida(tam[0], tam[1]) || (navegador && tam[1]<180)) continue;
      if (chrome && chrome.titulo && !titulo.includes(chrome.titulo)) continue;
      return { pos: w.position(), tam, titulo };
    }
    throw new Error("Solo hay una barra o una ventana minimizada. Restaura la ventana antes de continuar.");
  };
  const porRuta = (w, ruta) => { let e = w; for (const i of ruta) e = e.uiElements[i]; return e; };
  const pegar = (t) => {
    const app = Application.currentApplication();
    app.includeStandardAdditions = true;
    app.setTheClipboardTo(t);
    delay(0.05);
    se.keystroke("v", { using: "command down" });
    delay(0.15); // que el programa lea el portapapeles antes de la siguiente acción
  };

  switch (a.accion) {
    case "frontal": {
      const p = se.processes.whose({ frontmost: true })[0];
      return out({ pid: p.unixId(), nombre: p.name(), titulo: seguro(() => p.windows[0].name(), "") });
    }
    case "listar": {
      const ps = se.processes.whose({ backgroundOnly: false });
      const pids = ps.unixId(), nombres = ps.name();
      const res = [];
      for (let i = 0; i < pids.length; i++) {
        if (pids[i] === a.propio) continue;
        const titulos = seguro(() => ps[i].windows.name(), []);
        titulos.forEach((t, wi) => res.push({ pid: pids[i], wi, titulo: t || "(sin título)", proceso: nombres[i] }));
        // Navegadores: también sus pestañas (el programa de trabajo puede ser una web en otra pestaña)
        if (["Google Chrome", "Microsoft Edge", "Brave Browser", "Chromium"].includes(nombres[i])) {
          const nav = seguro(() => Application(nombres[i]), null);
          const ws = nav ? seguro(() => nav.windows(), []) : [];
          ws.forEach((w, wi) => seguro(() => w.tabs(), []).forEach((tb, ti) => {
            if (ti > 25) return;
            res.push({ pid: pids[i], wi, ti, pestana: true, titulo: seguro(() => tb.title(), ""), url: seguro(() => tb.url(), ""), proceso: nombres[i] });
          }));
        }
      }
      return out({ ventanas: res });
    }
    case "activar_pestana": {
      const nav = Application(a.proceso);
      const w = nav.windows[a.wi || 0];
      if (seguro(() => w.minimized(), false)) w.minimized = false;
      w.activeTabIndex = (a.ti || 0) + 1;
      seguro(() => { w.index = 1; return true; }, false);
      nav.activate();
      delay(0.3);
      return out({ titulo: seguro(() => w.activeTab.title(), a.proceso) });
    }
    case "activar": {
      const p = proc(a.pid);
      alFrente(p);
      seguro(() => p.windows[a.wi || 0].actions.byName("AXRaise").perform(), null);
      delay(0.2);
      return out({ titulo: seguro(() => p.windows[0].name(), p.name()) });
    }
    case "leer": {
      const p = proc(a.pid);
      if (!p.windows.length) throw new Error("SIN_VENTANAS");
      const w = p.windows[0];
      const INTER = ["AXButton", "AXTextField", "AXTextArea", "AXSecureTextField", "AXComboBox", "AXPopUpButton", "AXCheckBox",
        "AXRadioButton", "AXMenuButton", "AXMenuItem", "AXLink", "AXCell", "AXRow", "AXTab", "AXSlider", "AXIncrementor", "AXSearchField"];
      const HOJAS = ["AXStaticText", "AXButton", "AXTextField", "AXSecureTextField", "AXTextArea", "AXPopUpButton", "AXCheckBox", "AXRadioButton"];
      const items = [];
      let visitados = 0, cortado = false, largas = 0;
      // Cada pregunta a una ventana del Mac es lenta: tope de tiempo para no quedarse 60 s leyendo
      // (Contactos, Finder o Mail tienen listas de cientos de filas)
      const t0 = Date.now(), TOPE_MS = 5000, MAX_HIJOS = 40;
      // «buscar»: como una persona que va directa a lo que necesita: solo lo que contiene ese texto
      const quita = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const buscar = quita(a.buscar).trim();
      const encaja = (t) => !buscar || quita(t).indexOf(buscar) >= 0;
      const recorrer = (el, ruta, prof) => {
        if (prof > 14 || items.length > (buscar ? 30 : 320) || visitados > 2000) return;
        if (Date.now() - t0 > TOPE_MS) { cortado = true; return; }
        const hijos = el.uiElements;
        let roles = seguro(() => hijos.role(), []);
        if (!roles.length) return;
        // Listas largas: solo las primeras filas (lo de arriba es lo que se ve)
        const total = roles.length;
        if (!buscar && total > MAX_HIJOS * 1.5) { roles = roles.slice(0, MAX_HIJOS); largas++; items.push({ ruta: null, rol: "AXStaticText", nombre: "(lista larga: " + total + " elementos; se muestran los " + MAX_HIJOS + " primeros — usa el buscador del programa para encontrar uno concreto)" }); }
        visitados += roles.length;
        const vacio = roles.map(() => null);
        const nombres = seguro(() => hijos.name(), vacio);
        const descr = seguro(() => hijos.description(), vacio);
        const valores = seguro(() => hijos.value(), vacio);
        const subroles = seguro(() => hijos.subrole(), vacio);
        const activos = seguro(() => hijos.enabled(), roles.map(() => true));
        for (let i = 0; i < roles.length; i++) {
          const r = roles[i], rr = ruta.concat(i);
          const nombre = String(nombres[i] || descr[i] || "").replace(/\s+/g, " ").trim().slice(0, 120);
          const v = valores[i];
          const texto = typeof v === "string" || typeof v === "number" ? String(v) : "";
          const password = r === "AXSecureTextField" || subroles[i] === "AXSecureTextField";
          if (buscar && !encaja(nombre + " " + texto)) { if (HOJAS.indexOf(r) < 0) recorrer(hijos[i], rr, prof + 1); continue; }
          if (INTER.indexOf(r) >= 0 && activos[i] !== false) {
            const max = r === "AXTextArea" ? 6000 : 300;
            items.push({ ruta: rr, rol: r, nombre, valor: password ? "" : texto.slice(0, max), password });
          } else if ((r === "AXStaticText" || r === "AXHeading") && (texto || nombre)) {
            items.push({ ruta: null, rol: r, nombre: (texto || nombre).replace(/\s+/g, " ").trim().slice(0, 300) });
          }
          if (HOJAS.indexOf(r) < 0) recorrer(hijos[i], rr, prof + 1);
        }
      };
      recorrer(w, [], 0);
      if (cortado) items.push({ ruta: null, rol: "AXStaticText", nombre: "(ventana muy grande: lectura parcial por tiempo; mira la captura o usa el buscador del programa)" });
      return out({ titulo: seguro(() => w.name(), ""), proceso: p.name(), items });
    }
    case "clic": {
      const p = proc(a.pid);
      alFrente(p);
      const e = porRuta(p.windows[0], a.ruta);
      let hecho = false;
      if (a.doble) hecho = seguro(() => { e.actions.byName("AXOpen").perform(); return true; }, false);
      else hecho = seguro(() => { e.actions.byName("AXPress").perform(); return true; }, false);
      if (!hecho) {
        const pos = e.position(), tam = e.size();
        const x = pos[0] + tam[0] / 2, y = pos[1] + tam[1] / 2;
        se.click({ at: [x, y] });
        if (a.doble) { delay(0.05); se.click({ at: [x, y] }); }
      }
      delay(0.6);
      return out({ nombre: seguro(() => e.name(), "") });
    }
    case "escribir": {
      const p = proc(a.pid);
      alFrente(p);
      const e = porRuta(p.windows[0], a.ruta);
      seguro(() => { e.focused = true; return true; }, false);
      delay(0.15);
      let hecho = false;
      if (a.borrar) hecho = seguro(() => { e.value = a.texto; return true; }, false);
      if (!hecho) {
        if (a.borrar) { se.keystroke("a", { using: "command down" }); delay(0.08); se.keyCode(51); delay(0.08); }
        pegar(a.texto);
      }
      delay(0.2);
      const v = seguro(() => e.value(), null);
      return out({ valor: v == null ? null : String(v).slice(0, 300) });
    }
    case "muestra": {
      const p = se.processes.whose({ frontmost: true })[0];
      const pid = p.unixId();
      if (pid === a.propio) return out({ propia: true });
      const w = seguro(() => p.windows[0], null);
      let foco = {};
      const e = seguro(() => p.attributes.byName("AXFocusedUIElement").value(), null);
      if (e) {
        const rol = seguro(() => e.role(), "");
        const secreto = rol === "AXSecureTextField" || seguro(() => e.subrole(), "") === "AXSecureTextField";
        const v = secreto ? "(contraseña)" : seguro(() => e.value(), "");
        foco = { tipo: rol, nombre: String(seguro(() => e.name(), "") || seguro(() => e.description(), "") || ""), valor: typeof v === "string" || typeof v === "number" ? String(v).slice(0, 200) : "" };
      }
      return out({
        pid, proceso: p.name(), ventana: w ? seguro(() => w.name(), "") : "", foco,
        pos: w ? seguro(() => w.position(), null) : null, tam: w ? seguro(() => w.size(), null) : null,
      });
    }
    case "bounds": {
      const p = proc(a.pid);
      return out(geometria(p));
    }
    case "clicxy": {
      const b = geometria(proc(a.pid));
      if (b.id !== a.ventana.id || b.titulo !== a.ventana.titulo || b.pos.join() !== a.ventana.pos.join() || b.tam.join() !== a.ventana.tam.join()) throw new Error("La ventana cambió. Vuelve a capturar antes de pulsar.");
      ObjC.import("CoreGraphics");
      const pt = $.CGPointMake(a.x, a.y);
      const der = !!a.derecho;
      const tAbajo = der ? 3 : 1, tArriba = der ? 4 : 2, boton = der ? 1 : 0;
      $.CGEventPost(0, $.CGEventCreateMouseEvent($(), 5, pt, boton)); // mover
      if (a.soloMover) { delay(0.24); return out({}); }
      delay(0.08);
      const veces = a.doble ? 2 : 1;
      for (let i = 1; i <= veces; i++) {
        const ab = $.CGEventCreateMouseEvent($(), tAbajo, pt, boton);
        const ar = $.CGEventCreateMouseEvent($(), tArriba, pt, boton);
        $.CGEventSetIntegerValueField(ab, 1, i); // estado de clic (1 = simple, 2 = doble)
        $.CGEventSetIntegerValueField(ar, 1, i);
        $.CGEventPost(0, ab); $.CGEventPost(0, ar);
        delay(0.07);
      }
      delay(0.05);
      return out({});
    }
    case "teclear": {
      const p = proc(a.pid);
      alFrente(p);
      const t = String(a.texto || "");
      // Textos cortos: pulsaciones de teclado reales (sirven en desplegables, que no aceptan pegar). Largos: pegar.
      if (t.length <= 80 && /^[\x20-\x7e]*$/.test(t)) {
        se.keystroke(t);
        delay(0.05);
      } else pegar(t);
      return out({});
    }
    case "tecla": {
      const p = proc(a.pid);
      alFrente(p);
      const op = a.mods && a.mods.length ? { using: a.mods } : {};
      if (a.codigo != null) se.keyCode(a.codigo, op);
      else se.keystroke(a.caracter, op);
      delay(0.05);
      return out({});
    }
  }
  throw new Error("Acción desconocida: " + a.accion);
}`;

const CODIGOS = {
  enter: 36, intro: 36, return: 36, tab: 48, escape: 53, esc: 53, backspace: 51, retroceso: 51, delete: 117, supr: 117,
  arrowleft: 123, left: 123, izquierda: 123, arrowright: 124, right: 124, derecha: 124,
  arrowdown: 125, down: 125, abajo: 125, arrowup: 126, up: 126, arriba: 126,
  home: 115, inicio: 115, end: 119, fin: 119, pageup: 116, pagedown: 121, space: 49, espacio: 49,
};
const F = [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111];

// Nombres de programas de Windows que el modelo puede usar → su equivalente en Mac
const PROGRAMAS = {
  excel: "Microsoft Excel", winword: "Microsoft Word", word: "Microsoft Word", powerpnt: "Microsoft PowerPoint",
  powerpoint: "Microsoft PowerPoint", outlook: "Microsoft Outlook", notepad: "TextEdit", "bloc de notas": "TextEdit",
  explorer: "Finder", explorador: "Finder", calc: "Calculator", calculadora: "Calculator", chrome: "Google Chrome",
  msedge: "Microsoft Edge", edge: "Microsoft Edge", safari: "Safari", teams: "Microsoft Teams",
};

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

function traducirError(txt) {
  const t = String(txt || "");
  // Ojo: macOS usa -1719 tanto para "índice no válido" como para "sin permiso de asistencia": se mira el texto
  if (/Invalid index|índice no válido|Can.t get|No se puede obtener|-1728/i.test(t) && !/assistive|asistencia/i.test(t)) {
    return "Ese elemento ya no existe (la ventana ha cambiado). Vuelve a leer la ventana y usa los [ref] nuevos.";
  }
  if (/-25211|assistive|asistencia|not allowed|no está permitido|accessibility/i.test(t)) {
    return "DropRAG Desktop no tiene permiso de Accesibilidad. El usuario debe activarlo en Ajustes del Sistema › Privacidad y seguridad › Accesibilidad (marcar DropRAG Desktop o Electron) y volver a intentarlo. Díselo y para.";
  }
  if (/-1743|Apple ?Events|automation/i.test(t)) {
    return "macOS no deja controlar System Events. El usuario debe permitirlo en Ajustes del Sistema › Privacidad y seguridad › Automatización. Díselo y para.";
  }
  if (/ESE_PROGRAMA_YA_NO_ESTA/.test(t)) return "Ese programa ya no está abierto. Usa listar_ventanas o abrir_programa.";
  if (/SIN_VENTANAS/.test(t)) return "El programa no tiene ninguna ventana abierta. Prueba Cmd+N (pulsar_tecla 'Ctrl+N') o abrir_programa.";
  if (/Invalid index|Can.t get|-1728/i.test(t)) return "Ese elemento ya no existe (la ventana ha cambiado). Vuelve a leer la ventana.";
  return t.replace(/^.*execution error:\s*/i, "").replace(/\s*\(-?\d+\)\s*$/, "").trim().slice(0, 300) || "Error desconocido en el Mac";
}

class EjecutorMac {
  constructor(propioPid) {
    if (process.platform === "darwin") prepararAx();
    this.propio = Number(propioPid) || process.pid;
    this.objetivo = null; // pid del programa de trabajo (se usa su ventana del frente)
    this.rutas = new Map();
  }

  jxa(orden, timeoutMs = 40000) {
    return new Promise((ok, ko) => {
      execFile("osascript", ["-l", "JavaScript", "-e", SCRIPT, JSON.stringify(orden)], { timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) return ko(new Error(traducirError(stderr || err.message)));
        try { ok(JSON.parse(String(stdout).trim() || "{}")); } catch { ok({}); }
      });
    });
  }

  async frontal() { return this.jxa({ accion: "frontal" }); }

  async asegurarObjetivo() {
    if (this.objetivo) return this.objetivo;
    const f = await this.frontal();
    if (f.pid && f.pid !== this.propio) { this.objetivo = f.pid; return f.pid; }
    throw new Error("No hay ventana de trabajo. Usa listar_ventanas y activar_ventana, o abrir_programa.");
  }

  // Si tras una acción hay otro programa delante (un diálogo de otra app), pasa a ser el de trabajo
  // pid del programa de delante en ~20 ms (lsappinfo), sin arrancar AppleScript
  pidFrontal() {
    return new Promise((ok) => execFile("lsappinfo", ["front"], { timeout: 2000 }, (e, asn) => {
      if (e || !String(asn).trim()) return ok(0);
      execFile("lsappinfo", ["info", "-only", "pid", String(asn).trim()], { timeout: 2000 }, (e2, o) => ok(Number((String(o || "").match(/=\s*(\d+)/) || [])[1]) || 0));
    }));
  }

  async seguirFoco() {
    try {
      const rapido = await this.pidFrontal();
      if (rapido && (rapido === this.objetivo || rapido === this.propio)) return "";
      const f = await this.frontal();
      if (f.pid && f.pid !== this.propio && f.pid !== this.objetivo) {
        this.objetivo = f.pid;
        return ` Ahora la ventana activa es «${f.titulo || f.nombre}»: léela con leer_ventana.`;
      }
    } catch {}
    return "";
  }

  info(ref) {
    const i = this.rutas.get(Number(ref));
    if (!i) throw new Error(`No existe el elemento [${ref}]. Vuelve a leer la ventana (leer_ventana).`);
    return i;
  }

  async enviar(accion, a = {}) {
    switch (accion) {
      case "listar_ventanas": {
        const r = await this.jxa({ accion: "listar", propio: this.propio });
        const v = r.ventanas || [];
        if (!v.length) return { salida: "No hay ventanas abiertas. Usa abrir_programa." };
        this.pestanas = new Map();
        const lin = v.map((x) => {
          if (x.pestana) {
            const id = 1e10 + x.pid * 1e4 + Math.min(x.wi, 99) * 100 + Math.min(x.ti, 99);
            this.pestanas.set(id, x);
            return `id=${id} ·   pestaña «${x.titulo}» ${String(x.url || "").slice(0, 80)} · [${x.proceso}]`;
          }
          return `id=${x.pid * 100 + Math.min(x.wi, 99)} · ${x.titulo} · [${x.proceso}]${x.pid === this.objetivo && x.wi === 0 ? "  ← ventana de trabajo" : ""}`;
        });
        return { salida: "Ventanas abiertas:\n" + lin.join("\n") };
      }
      case "activar_ventana": {
        const id = Number(a.id);
        if (id >= 1e10) {
          const t = this.pestanas?.get(id);
          if (!t) throw new Error("Esa pestaña ya no está: vuelve a llamar a listar_ventanas.");
          const r = await this.jxa({ accion: "activar_pestana", proceso: t.proceso, wi: t.wi, ti: t.ti });
          this.objetivo = t.pid;
          return { salida: `Ventana de trabajo: pestaña «${r.titulo}» de ${t.proceso}. Léela con leer_ventana.` };
        }
        const pid = Math.floor(id / 100), wi = id % 100;
        const r = await this.jxa({ accion: "activar", pid, wi });
        this.objetivo = pid;
        return { salida: `Ventana de trabajo: «${r.titulo}». Léela con leer_ventana.` };
      }
      case "abrir_programa": {
        const nombre = String(a.nombre || "").trim();
        const antes = (await this.frontal().catch(() => ({}))).pid;
        const esRuta = /^(https?:\/\/|\/|~\/)/i.test(nombre) || /\.[a-z0-9]{2,5}$/i.test(nombre);
        const args = esRuta ? [nombre.replace(/^~\//, process.env.HOME + "/")] : ["-a", PROGRAMAS[nombre.toLowerCase()] || nombre];
        await new Promise((ok, ko) => execFile("open", args, { timeout: 20000 }, (err, _o, se) => (err ? ko(new Error(`No he podido abrir «${nombre}» en este Mac${se ? `: ${String(se).trim().slice(0, 150)}` : ""}. Comprueba el nombre del programa.`)) : ok())));
        for (let i = 0; i < 30; i++) {
          await dormir(300);
          const f = await this.frontal().catch(() => ({}));
          if (f.pid && f.pid !== this.propio && (f.pid !== antes || i > 10)) {
            this.objetivo = f.pid;
            await dormir(600);
            return { salida: `Abierto «${nombre}». Ventana de trabajo: «${f.titulo || f.nombre}». Léela con leer_ventana.` };
          }
        }
        return { salida: `He abierto «${nombre}», pero no ha aparecido delante. Usa listar_ventanas para buscarlo.` };
      }
      case "leer_ventana": {
        const pid = await this.asegurarObjetivo();
        let r = null;
        // Primero los ojos nativos (rápidos); si no están o fallan, AppleScript como antes
        const ax = await Promise.race([prepararAx(), new Promise((ok) => setTimeout(() => ok(null), 30))]);
        if (ax) {
          r = await new Promise((ok, ko) => execFile(ax, ["leer", String(pid), String(a.buscar || "")], { timeout: 15000, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
            if (err) {
              const t = String(stderr || err.message);
              if (/SIN_VENTANAS|-25211|assistive/i.test(t)) return ko(new Error(traducirError(t)));
              return ok(null);
            }
            try { ok(JSON.parse(String(stdout).trim())); } catch { ok(null); }
          }));
          if (r && r.cortado) (r.items = r.items || []).push({ ruta: null, rol: "AXStaticText", nombre: "(ventana muy grande: lectura parcial por tiempo; mira la captura o usa el buscador del programa)" });
        }
        if (!r) r = await this.jxa({ accion: "leer", pid, buscar: String(a.buscar || "") }, 20000);
        const TIPOS = {
          AXButton: "Botón", AXTextField: "Campo", AXTextArea: "Campo de texto", AXSecureTextField: "Campo", AXSearchField: "Campo de búsqueda",
          AXComboBox: "Desplegable", AXPopUpButton: "Desplegable", AXCheckBox: "Casilla", AXRadioButton: "Opción", AXMenuButton: "Menú",
          AXMenuItem: "Menú", AXLink: "Enlace", AXCell: "Celda", AXRow: "Fila", AXTab: "Pestaña", AXSlider: "Deslizador", AXIncrementor: "Selector numérico",
        };
        this.rutas = new Map();
        const refs = [];
        const lineas = [];
        let n = 0;
        for (const it of r.items || []) {
          if (!it.ruta) { lineas.push(`Texto: ${it.nombre}`); continue; }
          n++;
          this.rutas.set(n, { ruta: it.ruta, nombre: it.nombre, password: !!it.password });
          refs.push({ ref: n, tipo: it.rol, nombre: it.nombre, password: !!it.password });
          let l = `[${n}] ${TIPOS[it.rol] || it.rol} «${it.nombre}»`;
          if (it.password) l += " (contraseña)";
          else if (it.valor && it.valor !== it.nombre) l += it.rol === "AXTextArea" ? `\n    Contenido: ${it.valor.replace(/\n/g, "\n    ")}` : ` = "${it.valor}"`;
          lineas.push(l);
        }
        let cuerpo = lineas.join("\n");
        if (cuerpo.length > 14000) cuerpo = cuerpo.slice(0, 14000) + "\n[…ventana muy larga: recortada]";
        return { salida: `Ventana: «${r.titulo}» [${r.proceso}] id=${pid * 100}\nElementos (usa el número [ref] para clic/escribir):\n${cuerpo}`, refs, ventana: r.titulo || r.proceso };
      }
      case "clic":
      case "doble_clic": {
        const pid = await this.asegurarObjetivo();
        const i = this.info(a.ref);
        await this.jxa({ accion: "clic", pid, ruta: i.ruta, doble: accion === "doble_clic" });
        return { salida: `${accion === "doble_clic" ? "Doble clic" : "Clic"} en [${a.ref}] «${i.nombre}».${await this.seguirFoco()} Comprueba el resultado con leer_ventana.` };
      }
      case "escribir": {
        const pid = await this.asegurarObjetivo();
        const i = this.info(a.ref);
        if (i.password) throw new Error("BLOQUEADO POR SEGURIDAD: es un campo de contraseña. Las contraseñas las escribe el usuario.");
        const r = await this.jxa({ accion: "escribir", pid, ruta: i.ruta, texto: String(a.texto ?? ""), borrar: !!a.borrar });
        return { salida: `Escrito en [${a.ref}] «${i.nombre}».${r.valor != null ? ` Valor actual del campo: "${r.valor}".` : " Comprueba el resultado con leer_ventana."}` };
      }
      case "muestra": {
        const r = await this.jxa({ accion: "muestra", propio: this.propio }, 15000);
        if (r.propia || !a.imagen || !r.pos || !r.tam) return { salida: "", ...r };
        let estado = "granted";
        try { estado = require("electron").systemPreferences.getMediaAccessStatus("screen"); } catch {}
        if (estado !== "granted") return { salida: "", ...r };
        try {
          const fichero = require("path").join(require("os").tmpdir(), `droprag-muestra-${Date.now()}.jpg`);
          const ejecutar = (cmd, args) => new Promise((ok, ko) => execFile(cmd, args, { timeout: 20000 }, (err) => (err ? ko(err) : ok())));
          await ejecutar("screencapture", ["-x", "-t", "jpg", "-R", `${r.pos[0]},${r.pos[1]},${r.tam[0]},${r.tam[1]}`, fichero]);
          await ejecutar("sips", ["-Z", "1400", fichero]).catch(() => {});
          const fs = require("fs");
          r.imagen = "data:image/jpeg;base64," + fs.readFileSync(fichero).toString("base64");
          fs.unlink(fichero, () => {});
        } catch {}
        return { salida: "", ...r };
      }
      case "ampliar_zona": {
        // 🔍 Lupa: la zona de la última captura, fotografiada a resolución real (Retina)
        const c = this.captura;
        if (!c) throw new Error("Primero mira la ventana con ver_pantalla: la zona se indica en píxeles de esa captura.");
        const x1 = Math.max(0, Math.min(Number(a.x1), Number(a.x2))), x2 = Math.min(c.w, Math.max(Number(a.x1), Number(a.x2)));
        const y1 = Math.max(0, Math.min(Number(a.y1), Number(a.y2))), y2 = Math.min(c.h, Math.max(Number(a.y1), Number(a.y2)));
        if (!(x2 - x1 >= 8 && y2 - y1 >= 8)) throw new Error(`Zona demasiado pequeña o fuera de la ventana: pasa x1, y1 (arriba a la izquierda) y x2, y2 (abajo a la derecha) en píxeles de la última captura (${c.w}×${c.h}).`);
        const sx = c.tw / c.w, sy = c.th / c.h;
        const R = `${Math.round(c.x + x1 * sx)},${Math.round(c.y + y1 * sy)},${Math.max(1, Math.round((x2 - x1) * sx))},${Math.max(1, Math.round((y2 - y1) * sy))}`;
        const fichero = require("path").join(require("os").tmpdir(), `droprag-lupa-${Date.now()}.jpg`);
        const ejecutar = (cmd, args) => new Promise((ok, ko) => execFile(cmd, args, { timeout: 20000 }, (err) => (err ? ko(err) : ok())));
        await ejecutar("screencapture", ["-x", "-t", "jpg", "-R", R, fichero]);
        await ejecutar("sips", ["-Z", "1600", fichero]).catch(() => {});
        const fs = require("fs");
        const imagen = "data:image/jpeg;base64," + fs.readFileSync(fichero).toString("base64");
        fs.unlink(fichero, () => {});
        return { salida: `🔍 Zona (${Math.round(x1)}, ${Math.round(y1)})–(${Math.round(x2)}, ${Math.round(y2)}) de la última captura, ampliada a resolución real (imagen adjunta). Para hacer clic usa coordenadas de la captura completa (ver_pantalla), no de esta ampliación.`, imagen };
      }
      case "ver_pantalla": {
        this.captura = null;
        const pid = await this.asegurarObjetivo();
        let estado = "granted";
        try { estado = require("electron").systemPreferences.getMediaAccessStatus("screen"); } catch {}
        if (estado !== "granted") {
          if (a.silencioso) return { salida: "" }; // captura automática: sin permiso, se sigue solo con texto
          try { require("electron").shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"); } catch {}
          return { salida: "Falta el permiso de Grabación de pantalla para ver capturas. Se han abierto los Ajustes: el usuario debe activar DropRAG Desktop (o Electron) en Privacidad y seguridad › Grabación de pantalla y volver a abrir la app. Mientras tanto, sigue con leer_ventana." };
        }
        const ventana = await this.jxa({ accion: "bounds", pid });
        const { regionVisible, firma } = require("./pantallas");
        const monitores = require("electron").screen.getAllDisplays();
        const b = regionVisible(ventana, monitores);
        const fichero = require("path").join(require("os").tmpdir(), `droprag-captura-${Date.now()}.jpg`);
        const ejecutar = (cmd, args) => new Promise((ok, ko) => execFile(cmd, args, { timeout: 20000 }, (err) => (err ? ko(err) : ok())));
        // ⏱️ PANTALLA QUIETA: fotos seguidas hasta que dos salen iguales (máx. 1,5 s). Ni se mira antes de que
        // se redibuje (el agente se confundiría) ni se espera de más con pausas fijas.
        const fs0 = require("fs");
        const region = `${b.pos[0]},${b.pos[1]},${b.tam[0]},${b.tam[1]}`;
        try {
        const t0 = Date.now();
        await new Promise((r) => setTimeout(r, 120));
        let antes = null;
        for (;;) {
          await ejecutar("screencapture", ["-x", "-t", "jpg", "-R", region, fichero]);
          const ahora = fs0.readFileSync(fichero);
          if ((antes && antes.equals(ahora)) || Date.now() - t0 > 1500) break;
          antes = ahora;
          await new Promise((r) => setTimeout(r, 90));
        }
        this.ultimaEspera = Date.now() - t0;
        await ejecutar("sips", ["-Z", "1600", fichero]).catch(() => {});
        const bytes = fs0.readFileSync(fichero);
        const foto = require("electron").nativeImage.createFromBuffer(bytes);
        const {width:w, height:h} = foto.getSize();
        if (w < 64 || h < 48 || Math.abs(w*b.tam[1]/(h*b.tam[0])-1) > 0.03)
          throw new Error("Captura incompleta. Restaura la ventana y vuelve a mirar.");
        const mini = foto.resize({width:48,height:32}).toBitmap();
        if (!mini.some((v,i) => i%4 !== 3 && v > 24))
          throw new Error("Captura negra. Comprueba si la pantalla está bloqueada o falta permiso de grabación.");
        this.captura = { pid, ventana, firma: firma(monitores), x:b.pos[0], y:b.pos[1], tw:b.tam[0], th:b.tam[1], w,h };
        const imagen = "data:image/jpeg;base64," + bytes.toString("base64");
        const contexto = "Monitor " + b.monitor + " de " + monitores.length + ", escala " + b.escala + ", imagen " + w + "x" + h + (b.parcial ? ". Ventana parcialmente visible. No pulses controles fuera de la imagen. Si falta el objetivo pide colocar la ventana en un solo monitor." : ". Ventana completa.");
        return { salida: "Captura de «" + ventana.titulo + "». " + contexto, imagen, contexto };
        } finally { fs0.unlink(fichero, () => {}); }
      }
      case "mover_puntero":
      case "clic_posicion": {
        const pid = await this.asegurarObjetivo();
        const c = this.captura;
        if (!c) throw new Error("Primero mira la ventana con ver_pantalla: las coordenadas son las de esa imagen.");
        if (c.pid !== pid) throw new Error("La ventana de trabajo ha cambiado desde la última captura. Vuelve a llamar a ver_pantalla.");
        const x = Number(a.x), y = Number(a.y);
        if (!(x >= 0 && y >= 0 && x < c.w && y < c.h)) throw new Error(`Coordenadas fuera de la imagen (${c.w}×${c.h}).`);
        if (c.firma !== require("./pantallas").firma(require("electron").screen.getAllDisplays())) {
          this.captura = null;
          throw new Error("Ha cambiado la configuración de pantallas. Vuelve a mirar.");
        }
        await this.jxa({ accion: "clicxy", soloMover: accion === "mover_puntero", pid, ventana: c.ventana, x: c.x + (x * c.tw) / c.w, y: c.y + (y * c.th) / c.h, doble: !!a.doble, derecho: !!a.derecho });
        if (accion === "mover_puntero") return {salida:"Cursor movido sin pulsar."};
        return { salida: `${a.derecho ? "Clic derecho" : a.doble ? "Doble clic" : "Clic"} en (${x}, ${y}) de la captura.${await this.seguirFoco()} Mira el resultado con ver_pantalla.` };
      }
      case "teclear": {
        const pid = await this.asegurarObjetivo();
        await this.jxa({ accion: "teclear", pid, texto: String(a.texto || "") });
        return { salida: `Escrito en el campo activo.${await this.seguirFoco()} Comprueba el resultado con ver_pantalla.` };
      }
      case "pulsar_tecla":
      case "desplazar": {
        const pid = await this.asegurarObjetivo();
        const tecla = accion === "desplazar" ? (a.direccion === "arriba" ? "PageUp" : "PageDown") : String(a.tecla || "");
        const partes = tecla.split("+").map((s) => s.trim()).filter(Boolean);
        if (!partes.length) throw new Error("Tecla vacía.");
        const mods = [];
        for (const m of partes.slice(0, -1)) {
          const ml = m.toLowerCase();
          // Los atajos de Windows (Ctrl+S…) en Mac son con Cmd
          if (["ctrl", "control", "cmd", "command", "comando"].includes(ml)) mods.push("command down");
          else if (["alt", "option", "opción"].includes(ml)) mods.push("option down");
          else if (["shift", "mayus", "mayús"].includes(ml)) mods.push("shift down");
          else throw new Error(`Modificador no reconocido: ${m} (usa Ctrl/Cmd, Alt u Shift).`);
        }
        const k = partes[partes.length - 1], kl = k.toLowerCase();
        const orden = { accion: "tecla", pid, mods };
        if (CODIGOS[kl] != null) orden.codigo = CODIGOS[kl];
        else if (/^f([1-9]|1[0-2])$/.test(kl)) orden.codigo = F[Number(kl.slice(1)) - 1];
        else if (k.length === 1) orden.caracter = kl;
        else throw new Error(`Tecla no reconocida: ${k}`);
        await this.jxa(orden);
        return { salida: accion === "desplazar" ? `Desplazado hacia ${a.direccion}. Vuelve a leer la ventana.` : `Pulsado ${tecla}.${await this.seguirFoco()}` };
      }
    }
    throw new Error(`Acción desconocida: ${accion}`);
  }

  cerrar() {}
}

module.exports = { EjecutorMac };
