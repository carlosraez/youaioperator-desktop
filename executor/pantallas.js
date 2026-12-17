"use strict";
// Las posiciones de AX y Electron son puntos globales, no píxeles Retina.
function firma(monitores) {
  return JSON.stringify(monitores.map(({id,bounds,scaleFactor,rotation}) =>
    [id,bounds.x,bounds.y,bounds.width,bounds.height,scaleFactor,rotation]).sort((a,b)=>a[0]-b[0]));
}
function regionVisible({pos:[x,y],tam:[w,h]}, monitores) {
  let mejor, area = 0;
  monitores.forEach(({bounds:b,scaleFactor},i)=>{
    const iz = Math.max(x,b.x), arriba = Math.max(y,b.y);
    const ancho = Math.min(x+w,b.x+b.width)-iz;
    const alto = Math.min(y+h,b.y+b.height)-arriba;
    if (ancho < 90 || alto < 64 || ancho/alto >= 12 || ancho*alto <= area) return;
    area = ancho*alto;
    mejor = {pos:[iz,arriba],tam:[ancho,alto],monitor:i+1,escala:scaleFactor,parcial:ancho<w || alto<h};
  });
  if (!mejor) throw new Error("Ventana fuera de pantalla o demasiado pequeña. Vuelve a colocarla en un monitor visible.");
  return mejor;
}
module.exports = {firma,regionVisible};
