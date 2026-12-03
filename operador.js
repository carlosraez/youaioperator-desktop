// ═══════════════════════════════════════════════════════════════════════════
// DropRAG Desktop — OPERADOR (el "empleado digital")
// Vigila carpetas y una agenda, y pone tareas en cola para el agente cuando:
//   · llega un archivo nuevo a una carpeta
//   · es una hora concreta (todos los días o solo laborables)
//   · pasan X minutos (p. ej. revisar el correo)
// Lo que no sabe resolver lo deja en "Dudas" y avisa con una notificación.
// Al final del día prepara un parte. Todo se guarda en local (userData).
// No escucha el micrófono: solo reacciona a carpetas y horas.
// ═══════════════════════════════════════════════════════════════════════════
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");

const IGNORAR = /(^~\$|^\.|\.tmp$|\.crdownload$|\.part$|\.download$|\.partial$|desktop\.ini$|thumbs\.db$)/i;
const MAX_REGISTRO = 600;
const MAX_VISTOS = 3000;

class Operador extends EventEmitter {
  constructor(dir) {
    super();
    this.fichero = path.join(dir, "operador.json");
    this.ficheroRegistro = path.join(dir, "operador-registro.json");
    this.cfg = this.leer(this.fichero, { activo: false, parteHora: "18:30", reglas: [] });
    this.registro = this.leer(this.ficheroRegistro, []);
    this.vigias = new Map();   // id de regla → fs.FSWatcher
    this.pendientes = new Map(); // ruta → temporizador (espera a que termine de copiarse)
    this.reloj = null;
  }

  leer(f, def) {
    try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return def; }
  }
  guardar() {
    fs.writeFileSync(this.fichero, JSON.stringify(this.cfg, null, 2));
  }
  guardarRegistro() {
    if (this.registro.length > MAX_REGISTRO) this.registro = this.registro.slice(-MAX_REGISTRO);
    fs.writeFileSync(this.ficheroRegistro, JSON.stringify(this.registro));
  }

  estado() {
    return { ...this.cfg, registro: this.registro.slice(-200) };
  }

  // ── Configuración ──────────────────────────────────────────────────────────
  activar(v) {
    this.cfg.activo = !!v;
    this.guardar();
    this.reiniciar();
    return this.estado();
  }
  ponerParte(hora) {
    if (/^\d{2}:\d{2}$/.test(hora || "") || hora === "") { this.cfg.parteHora = hora; this.guardar(); }
    return this.estado();
  }
  guardarRegla(r) {
    const limpia = {
      id: /^[a-z0-9]{6,20}$/.test(r?.id || "") ? r.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      nombre: String(r?.nombre || "").trim().slice(0, 80) || "Tarea automática",
      tipo: ["carpeta", "horario", "intervalo"].includes(r?.tipo) ? r.tipo : "carpeta",
      carpeta: String(r?.carpeta || "").slice(0, 500),
      hora: /^\d{2}:\d{2}$/.test(r?.hora || "") ? r.hora : "09:00",
      laborables: r?.laborables !== false,
      cadaMin: Math.min(Math.max(parseInt(r?.cadaMin, 10) || 30, 5), 1440),
      instrucciones: String(r?.instrucciones || "").trim().slice(0, 4000),
      activa: r?.activa !== false,
    };
    if (limpia.tipo === "carpeta") {
      try { if (!fs.statSync(limpia.carpeta).isDirectory()) throw 0; }
      catch { throw new Error("Elige una carpeta que exista"); }
    }
    if (!limpia.instrucciones) throw new Error("Escribe qué tiene que hacer");
    const i = this.cfg.reglas.findIndex((x) => x.id === limpia.id);
    if (i >= 0) this.cfg.reglas[i] = { ...this.cfg.reglas[i], ...limpia };
    else {
      if (this.cfg.reglas.length >= 50) throw new Error("Máximo 50 reglas");
      // Los archivos que ya estaban en la carpeta no se tocan: solo los que lleguen a partir de ahora
      limpia.vistos = limpia.tipo === "carpeta" ? this.listar(limpia.carpeta) : [];
      this.cfg.reglas.push(limpia);
    }
    this.guardar();
    this.reiniciar();
    return this.estado();
  }
  borrarRegla(id) {
    this.cfg.reglas = this.cfg.reglas.filter((x) => x.id !== id);
    this.guardar();
    this.reiniciar();
    return this.estado();
  }

  // ── Registro: lo que ha hecho, y las dudas pendientes ──────────────────────
  anotar(e) {
    const i = this.registro.findIndex((x) => x.id === e.id);
    if (i >= 0) this.registro[i] = { ...this.registro[i], ...e };
    else this.registro.push({ fecha: Date.now(), ...e });
    this.guardarRegistro();
    return this.estado();
  }

  // ── Vigilancia ─────────────────────────────────────────────────────────────
  listar(dir) {
    try { return fs.readdirSync(dir).filter((n) => !IGNORAR.test(n)).slice(0, MAX_VISTOS); } catch { return []; }
  }

  iniciar() {
    this.reiniciar();
  }

  parar() {
    for (const w of this.vigias.values()) { try { w.close(); } catch {} }
    this.vigias.clear();
    for (const t of this.pendientes.values()) clearTimeout(t);
    this.pendientes.clear();
    clearInterval(this.reloj);
    this.reloj = null;
  }

  reiniciar() {
    this.parar();
    if (!this.cfg.activo) return;
    for (const r of this.cfg.reglas) {
      if (!r.activa || r.tipo !== "carpeta") continue;
      try {
        const w = fs.watch(r.carpeta, { persistent: false }, (_ev, nombre) => { if (nombre) this.posibleNuevo(r.id, String(nombre)); });
        w.on("error", () => {});
        this.vigias.set(r.id, w);
        // Por si llegó algo con la app cerrada o el ordenador dormido
        this.repasar(r.id);
      } catch (e) {
        this.emit("aviso", `No puedo vigilar la carpeta de «${r.nombre}»: ${e.message}`);
      }
    }
    this.reloj = setInterval(() => this.tic(), 30000);
    this.tic();
  }

  repasar(id) {
    const r = this.cfg.reglas.find((x) => x.id === id);
    if (!r) return;
    const vistos = new Set(r.vistos || []);
    for (const n of this.listar(r.carpeta)) if (!vistos.has(n)) this.posibleNuevo(id, n);
  }

  posibleNuevo(id, nombre) {
    if (IGNORAR.test(nombre)) return;
    const r = this.cfg.reglas.find((x) => x.id === id);
    if (!r || (r.vistos || []).includes(nombre)) return;
    const ruta = path.join(r.carpeta, nombre);
    clearTimeout(this.pendientes.get(ruta));
    // Espera a que el archivo deje de crecer (se está copiando o descargando)
    let tam = -1;
    const comprobar = () => {
      let st;
      try { st = fs.statSync(ruta); } catch { this.pendientes.delete(ruta); return; }
      if (!st.isFile()) { this.pendientes.delete(ruta); return; }
      if (st.size !== tam || st.size === 0) { tam = st.size; this.pendientes.set(ruta, setTimeout(comprobar, 2500)); return; }
      this.pendientes.delete(ruta);
      if ((r.vistos || []).includes(nombre)) return;
      r.vistos = [...(r.vistos || []), nombre].slice(-MAX_VISTOS);
      this.guardar();
      this.emit("tarea", {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        reglaId: r.id, regla: r.nombre, instrucciones: r.instrucciones,
        motivo: `Ha llegado un archivo nuevo: ${ruta}`, archivo: ruta,
      });
    };
    this.pendientes.set(ruta, setTimeout(comprobar, 1500));
  }

  tic() {
    const ahora = new Date();
    const hhmm = `${String(ahora.getHours()).padStart(2, "0")}:${String(ahora.getMinutes()).padStart(2, "0")}`;
    const hoy = ahora.toLocaleDateString("sv-SE");
    const laborable = ahora.getDay() >= 1 && ahora.getDay() <= 5;
    let cambios = false;
    for (const r of this.cfg.reglas) {
      if (!r.activa) continue;
      if (r.tipo === "horario") {
        if (r.laborables && !laborable) continue;
        // Toca si ya es la hora y hoy aún no se ha hecho (si el PC estaba dormido, se hace al despertar)
        if (hhmm >= r.hora && r.ultimoDia !== hoy) {
          r.ultimoDia = hoy; cambios = true;
          this.emit("tarea", { id: Date.now().toString(36) + r.id, reglaId: r.id, regla: r.nombre, instrucciones: r.instrucciones, motivo: `Es la hora programada (${r.hora})` });
        }
      } else if (r.tipo === "intervalo") {
        if (r.laborables && !laborable) continue;
        if (!r.ultimo || Date.now() - r.ultimo >= r.cadaMin * 60000) {
          const primera = !r.ultimo;
          r.ultimo = Date.now(); cambios = true;
          if (!primera) this.emit("tarea", { id: Date.now().toString(36) + r.id, reglaId: r.id, regla: r.nombre, instrucciones: r.instrucciones, motivo: `Revisión periódica (cada ${r.cadaMin} min)` });
        }
      }
    }
    if (this.cfg.parteHora && hhmm >= this.cfg.parteHora && this.cfg.ultimoParte !== hoy) {
      this.cfg.ultimoParte = hoy; cambios = true;
      this.emit("parte", this.parte(hoy));
    }
    if (cambios) this.guardar();
  }

  parte(dia = new Date().toLocaleDateString("sv-SE")) {
    const deHoy = this.registro.filter((e) => new Date(e.fecha).toLocaleDateString("sv-SE") === dia);
    return {
      dia,
      hechas: deHoy.filter((e) => e.estado === "hecho"),
      dudas: this.registro.filter((e) => e.estado === "duda"),
      errores: deHoy.filter((e) => e.estado === "error"),
    };
  }
}

module.exports = { Operador };
