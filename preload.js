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
  loginCancelar: () => ipcRenderer.invoke("login:cancelar"),
});
