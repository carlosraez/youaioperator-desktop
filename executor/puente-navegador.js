// ═══════════════════════════════════════════════════════════════════════════
// DropRAG Desktop ↔ extensión de Chrome "DropRAG Agente"
// La app escucha en 127.0.0.1 y la extensión se conecta. Así el agente de escritorio
// usa la extensión (lectura exacta de la página y clic preciso) para la parte web de una tarea.
//
// Seguridad:
// - Solo se acepta el origen chrome-extension://<id fijo de la extensión> (una web no puede falsificarlo).
// - Las dos partes demuestran que están conectadas con la MISMA cuenta de DropRAG (token de Firebase).
// ═══════════════════════════════════════════════════════════════════════════
const { WebSocketServer } = require("ws");
const { EventEmitter } = require("events");

const PUERTO = 47821;
// ID de desarrollo (extensión cargada a mano) + ID que asigne la Chrome Web Store (config.js → idsExtension)
let extra = [];
try { extra = require("../config").idsExtension || []; } catch {}
const IDS_EXTENSION = ["mnejienbgpillhlkdidccikkfnlkjokg", ...extra].filter((x) => /^[a-p]{32}$/.test(x));
const ORIGENES = new Set(IDS_EXTENSION.map((id) => `chrome-extension://${id}`));

class PuenteNavegador extends EventEmitter {
  // cuenta: { token: () => Promise<string>, uid: (idToken) => Promise<string> }
  constructor(cuenta) {
    super();
    this.cuenta = cuenta;
    this.ws = null;
    this.conectado = false;
    this.pendientes = new Map();
    this.siguienteId = 1;
    this.servidor = null;
    this.latido = null;
  }

  iniciar() {
    try {
      this.servidor = new WebSocketServer({
        host: "127.0.0.1",
        port: PUERTO,
        verifyClient: ({ origin }) => ORIGENES.has(origin),
      });
    } catch (e) {
      console.error("[puente] no se pudo abrir el puerto", e);
      return;
    }
    this.servidor.on("error", (e) => console.error("[puente]", e.message));
    this.servidor.on("connection", (ws) => this.alConectar(ws));
  }

  alConectar(ws) {
    let verificado = false;
    const limite = setTimeout(() => { if (!verificado) ws.close(4001, "sin saludo"); }, 10000);

    ws.on("message", async (raw) => {
      let m;
      try { m = JSON.parse(String(raw)); } catch { return; }

      // 1) Saludo: la extensión manda su token; tiene que ser de la misma cuenta que la app
      if (!verificado) {
        if (m.tipo !== "hola" || !m.idToken) return ws.close(4002, "saludo no válido");
        try {
          const propio = await this.cuenta.token();
          const [uidExt, uidApp] = await Promise.all([this.cuenta.uid(m.idToken), this.cuenta.uid(propio)]);
          if (!uidExt || uidExt !== uidApp) {
            ws.send(JSON.stringify({ tipo: "rechazado", motivo: "La extensión y la app tienen cuentas de DropRAG distintas." }));
            return ws.close(4003, "cuentas distintas");
          }
          verificado = true;
          clearTimeout(limite);
          // La app también se identifica, para que la extensión compruebe que habla con nuestra app
          ws.send(JSON.stringify({ tipo: "bienvenido", idToken: propio }));
          this.ws?.close(4004, "sustituida");
          this.ws = ws;
          this.conectado = true;
          this.emit("estado", true);
          clearInterval(this.latido);
          this.latido = setInterval(() => { try { ws.send(JSON.stringify({ tipo: "ping" })); } catch {} }, 20000);
        } catch (e) {
          ws.send(JSON.stringify({ tipo: "rechazado", motivo: "La app no tiene la sesión iniciada." }));
          ws.close(4005, "sin sesion");
        }
        return;
      }

      // 2) Respuestas a acciones
      if (m.tipo === "resultado" && this.pendientes.has(m.id)) {
        const p = this.pendientes.get(m.id);
        clearTimeout(p.t);
        this.pendientes.delete(m.id);
        p.ok(m.resultado || { pasos: [], salida: "Hecho." });
      }
    });

    ws.on("close", () => {
      clearTimeout(limite);
      if (this.ws === ws) {
        this.ws = null;
        this.conectado = false;
        clearInterval(this.latido);
        for (const p of this.pendientes.values()) { clearTimeout(p.t); p.ok({ pasos: ["⚠️ Chrome se ha desconectado"], salida: "Error: la extensión de Chrome se ha desconectado. Si sigue haciendo falta la web, pide al usuario que abra Chrome." }); }
        this.pendientes.clear();
        this.emit("estado", false);
      }
    });
    ws.on("error", () => {});
  }

  // nombre: acción de la extensión (leer_pagina, clic, escribir, navegar…)
  enviar(nombre, args = {}, opciones = {}, timeoutMs = 90000) {
    if (!this.conectado || !this.ws) {
      return Promise.resolve({
        pasos: ["⚠️ Chrome no está conectado"],
        salida: "La extensión DropRAG Agente de Chrome no está conectada. Pide al usuario que abra Chrome (con la extensión instalada y su cuenta iniciada) o usa abrir_programa con la URL y leer_ventana.",
      });
    }
    const id = this.siguienteId++;
    return new Promise((ok) => {
      const t = setTimeout(() => {
        this.pendientes.delete(id);
        ok({ pasos: ["⚠️ Chrome no responde"], salida: `Error: la acción ${nombre} en Chrome ha tardado demasiado.` });
      }, timeoutMs);
      this.pendientes.set(id, { ok, t });
      this.ws.send(JSON.stringify({ tipo: "accion", id, nombre, args, opciones }));
    });
  }

  fin() {
    try { this.ws?.send(JSON.stringify({ tipo: "fin" })); } catch {}
  }

  cerrar() {
    clearInterval(this.latido);
    try { this.servidor?.close(); } catch {}
  }
}

module.exports = { PuenteNavegador, PUERTO, ID_EXTENSION: IDS_EXTENSION[0], IDS_EXTENSION };
