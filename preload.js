// Puente seguro entre la ventana del chat y el proceso principal
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("droprag", {
  config: () => ipcRenderer.invoke("config"),
  sesionLeer: () => ipcRenderer.invoke("sesion:leer"),
  sesionGuardar: (s) => ipcRenderer.invoke("sesion:guardar", s),
  sesionBorrar: () => ipcRenderer.invoke("sesion:borrar"),
  accion: (nombre, args, opciones) => ipcRenderer.invoke("accion", nombre, args, opciones),
  encima: (valor) => ipcRenderer.invoke("encima", valor),
  permisos: (preguntar = true) => ipcRenderer.invoke("permisos", preguntar),
  abrirAccesibilidad: () => ipcRenderer.invoke("abrir:accesibilidad"),
  loginNavegador: () => ipcRenderer.invoke("login:navegador"),
  navegadorEstado: () => ipcRenderer.invoke("navegador:estado"),
  alCambiarNavegador: (cb) => ipcRenderer.on("navegador:estado", (_e, v) => cb(!!v)),
  finTarea: () => ipcRenderer.invoke("tarea:fin"),
  grabarEmpezar: () => ipcRenderer.invoke("grabar:empezar"),
  grabarTerminar: (cancelar = false) => ipcRenderer.invoke("grabar:terminar", cancelar),
  alGrabar: (cb) => { ipcRenderer.on("grabar:pasos", (_e, n) => cb({ pasos: n })); ipcRenderer.on("grabar:limite", () => cb({ limite: true })); },
  convListar: () => ipcRenderer.invoke("conv:listar"),
  convLeer: (id) => ipcRenderer.invoke("conv:leer", id),
  convGuardar: (c) => ipcRenderer.invoke("conv:guardar", c),
  convBorrar: (id) => ipcRenderer.invoke("conv:borrar", id),
  loginCancelar: () => ipcRenderer.invoke("login:cancelar"),
  // Operador (empleado digital)
  opEstado: () => ipcRenderer.invoke("operador:estado"),
  opActivar: (v) => ipcRenderer.invoke("operador:activar", v),
  opRegla: (r) => ipcRenderer.invoke("operador:regla", r),
  opBorrar: (id) => ipcRenderer.invoke("operador:borrar", id),
  opAnotar: (e) => ipcRenderer.invoke("operador:anotar", e),
  opParteHora: (h) => ipcRenderer.invoke("operador:parteHora", h),
  opParte: () => ipcRenderer.invoke("operador:parte"),
  opSiguiente: () => ipcRenderer.invoke("operador:siguiente"),
  opAviso: (t, c) => ipcRenderer.invoke("operador:aviso", t, c),
  opElegirCarpeta: () => ipcRenderer.invoke("operador:elegirCarpeta"),
  alOperador: (cb) => {
    ipcRenderer.on("operador:hay", (_e, n) => cb({ tipo: "hay", n }));
    ipcRenderer.on("operador:parte", (_e, p) => cb({ tipo: "parte", parte: p }));
    ipcRenderer.on("operador:aviso", (_e, t) => cb({ tipo: "aviso", texto: t }));
  },
  microPermiso: () => ipcRenderer.invoke("micro:permiso"),
  demoPreparar: () => ipcRenderer.invoke("demo:preparar"),
  demoOtraFactura: () => ipcRenderer.invoke("demo:otraFactura"),
  demoAbrir: (ruta) => ipcRenderer.invoke("demo:abrir", ruta),
  reconocer: () => ipcRenderer.invoke("reconocer"),
  resetLocal: () => ipcRenderer.invoke("reset:local"),
  elegirDocumentos: () => ipcRenderer.invoke("elegir:documentos"),
  compartir: (v) => ipcRenderer.invoke("compartir", v),
  alEsperar: (cb) => ipcRenderer.on("operador:esperando", (_e, v) => cb(!!v)),
  observarEstado: () => ipcRenderer.invoke("observar:estado"),
  observarActivar: (v) => ipcRenderer.invoke("observar:activar", v),
  observarBorrar: () => ipcRenderer.invoke("observar:borrar"),
  abrirExterno: (url) => ipcRenderer.invoke("abrir:externo", url),
});
