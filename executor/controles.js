// Posiciones relativas a la última imagen, nunca al escritorio virtual.
const normal = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f&]/g,"").toLowerCase().trim().replace(/\s+/g," ");
function localizar(controles, accion) {
  const {x,y} = accion;
  const nombre = normal(accion.element).replace(/^(?:menu|opcion|boton)\s+/, "").replace(/^[«"']|[»"']$/g,"");
  const puntos = controles.filter(c=>Number.isFinite(c.x) && Number.isFinite(c.y) && c.texto);
  for (const origen of ["menu","ocr"]) {
    const lista = puntos.filter(c=>c.origen===origen && nombre && normal(c.texto)===nombre);
    if (lista.length > 1) return {error:"Etiqueta duplicada. Identifica la fila o usa el teclado."};
    if (lista.length===1) {
      const c=lista[0];
      if (Math.abs(c.x-x)>Math.max(120,c.w/2) || Math.abs(c.y-y)>Math.max(26,c.h/2))
        return {error:"La posición solicitada no coincide con la etiqueta. Consulta los controles actuales."};
      return c;
    }
  }
  const debajo=puntos.find(c=>Math.abs(c.x-x)<=c.w/2 && Math.abs(c.y-y)<=c.h/2);
  if (debajo?.origen==="menu" && nombre && !nombre.includes(normal(debajo.texto)))
    return {error:"El punto corresponde a otro menú. Comprueba el nombre y la posición."};
  return {x,y,texto:debajo?.texto,origen:"visual"};
}
module.exports={localizar};
