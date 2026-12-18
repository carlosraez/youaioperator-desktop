// Solo se cede el turno en acciones que pueden tocar la sesión interactiva.
const escritorio = new Set(["activar_ventana","abrir_programa","clic","doble_clic","escribir","pulsar_tecla","desplazar","clic_posicion","teclear","rellenar_pantalla","pantalla","clic_relativo","captura_pantalla","ver_pantalla","ampliar_zona","leer_ventana"]);
function necesitaTurno(nombre,args) {
  return escritorio.has(nombre) && !(nombre==="pantalla" && ["wait","screenshot"].includes(args?.accion?.type));
}
function creaTurno({ahora, inactividad, dormir, avisar, bloqueado, compartir}) {
  let propia=-Infinity, captura=null, epoca=0;
  function interrumpir(){epoca++; captura=null; propia=-Infinity;}
  async function esperar(nombre,args) {
    if (!necesitaTurno(nombre,args)) return;
    const inicio=epoca;
    let aviso="", intervino=false;
    try {
      while (true) {
        if (inicio!==epoca) return "cancelada";
        const idle=inactividad();
        // Electron redondea el tiempo de inactividad a segundos enteros.
        const ultimo=ahora()-idle*1000;
        const persona=compartir() && ultimo>propia+1000;
        const motivo=bloqueado() ? "bloqueado" : persona && idle<8 ? "ocupado" : "";
        if (persona && captura!==null && ultimo>captura+1000) intervino=true;
        if (!motivo) break;
        if (motivo!==aviso) { aviso=motivo; avisar(aviso); }
        intervino=true;
        await dormir(300);
      }
    } finally { if (aviso) avisar(""); }
    // Tras una intervención no reproducir instrucciones basadas en la pantalla anterior.
    if (intervino && !["activar_ventana","abrir_programa","captura_pantalla","ver_pantalla","leer_ventana"].includes(nombre))
      return "releer";
  }
  function terminar(nombre,args,resultado) {
    if (!necesitaTurno(nombre,args)) return;
    if (["captura_pantalla","ver_pantalla","leer_ventana"].includes(nombre)) {
      captura=resultado?.imagen || nombre==="leer_ventana" ? ahora() : null;
    } else if (!resultado?.confirmar && !/^(Error|⛔|BLOQUEADO)/.test(resultado?.salida||"")) propia=ahora();
  }
  return {esperar,terminar,interrumpir};
}
module.exports={creaTurno,necesitaTurno};
