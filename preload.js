// Puente seguro entre la ventana del chat y el proceso principal
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("droprag", {
  config: () => ipcRenderer.invoke("config"),
  sesionLeer: () => ipcRenderer.invoke("sesion:leer"),
  sesionGuardar: (s) => ipcRenderer.invoke("sesion:guardar", s),
  sesionBorrar: () => ipcRenderer.invoke("sesion:borrar"),
  accion: (nombre, args, opciones) => ipcRenderer.invoke("accion", nombre, args, opciones),
  encima: (valor) => ipcRenderer.invoke("encima", valor),
  permisos: () => ipcRenderer.invoke("permisos"),
  loginNavegador: () => ipcRenderer.invoke("login:navegador"),
  loginCancelar: () => ipcRenderer.invoke("login:cancelar"),
});
