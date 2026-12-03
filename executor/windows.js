// DropRAG Desktop — puente con el ejecutor de Windows (PowerShell + UI Automation)
const { spawn } = require("child_process");
const path = require("path");
const readline = require("readline");

class EjecutorWindows {
  constructor(propiaVentana = "0") {
    this.propia = String(propiaVentana);
    this.ps = null;
    this.pendientes = new Map();
    this.siguienteId = 1;
    this.listo = null;
  }

  iniciar() {
    if (this.ps) return this.listo;
    // Dentro del instalador el .ps1 va desempaquetado (asarUnpack), no dentro del .asar
    const script = path.join(__dirname, "uia.ps1").replace("app.asar", "app.asar.unpacked");
    this.ps = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", script, "-PropiaVentana", this.propia],
      { windowsHide: true }
    );
    this.listo = new Promise((ok, ko) => {
      this.pendientes.set(0, { ok, ko, t: setTimeout(() => ko(new Error("El ejecutor de Windows no arranca")), 20000) });
    });
    readline.createInterface({ input: this.ps.stdout }).on("line", (l) => {
      let r;
      try { r = JSON.parse(l.replace(/^﻿/, "")); } catch { return; }
      const p = this.pendientes.get(r.id);
      if (!p) return;
      clearTimeout(p.t);
      this.pendientes.delete(r.id);
      r.ok ? p.ok(r) : p.ko(new Error(r.error || "Error del ejecutor"));
    });
    this.ps.stderr.on("data", (d) => console.error("[uia]", String(d)));
    this.ps.on("exit", () => {
      for (const p of this.pendientes.values()) { clearTimeout(p.t); p.ko(new Error("El ejecutor de Windows se ha cerrado")); }
      this.pendientes.clear();
      this.ps = null;
    });
    return this.listo;
  }

  async enviar(accion, args = {}, timeoutMs = 45000) {
    await this.iniciar();
    const id = this.siguienteId++;
    return new Promise((ok, ko) => {
      const t = setTimeout(() => {
        this.pendientes.delete(id);
        ko(new Error(`La acción ${accion} ha tardado demasiado. El programa puede estar bloqueado o esperando.`));
        this.cerrar(); // se reinicia en la siguiente acción
      }, timeoutMs);
      this.pendientes.set(id, { ok, ko, t });
      this.ps.stdin.write(JSON.stringify({ id, accion, args }) + "\n");
    });
  }

  cerrar() {
    try { this.ps?.kill(); } catch {}
    this.ps = null;
  }
}

module.exports = { EjecutorWindows };
