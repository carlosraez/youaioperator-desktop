const assert=require("node:assert/strict");
const {creaTurno}=require("../executor/turno");
(async()=>{
  let t=20000,last=0,locked=false,share=true,sleep,events=[];
  const gate=creaTurno({ahora:()=>t,inactividad:()=>Math.floor((t-last)/1000),avisar:m=>events.push(m),
    bloqueado:()=>locked,compartir:()=>share,dormir:async ms=>{t+=ms;sleep?.();}});
  const action={accion:{type:"click"}};
  gate.terminar("captura_pantalla",{}, {imagen:"x"});
  t+=4000; last=t;
  await gate.esperar("listar_ventanas");await gate.esperar("web_leer_pagina");
  assert.deepEqual(events,[]);
  assert.equal(await gate.esperar("pantalla",action),"releer");
  assert.ok(t-last>=8000);assert.deepEqual(events,["ocupado",""]);
  gate.terminar("captura_pantalla",{}, {imagen:"y"});
  assert.equal(await gate.esperar("pantalla",action),undefined);
  last=t;gate.terminar("pantalla",action,{salida:"ok"});t+=2200;
  await gate.esperar("captura_pantalla");assert.equal(events.length,2);
  locked=true;share=false;sleep=()=>gate.interrumpir();
  assert.equal(await gate.esperar("teclear"),"cancelada");
  assert.deepEqual(events.slice(-2),["bloqueado",""]);
  locked=false; last=t;
  assert.equal(await gate.esperar("teclear"),undefined);
  share=true; sleep=()=>{last=t;if(t>1900000)gate.interrumpir()};
  assert.equal(await gate.esperar("captura_pantalla"),"cancelada");
  console.log("Turnos, bloqueo, captura caducada y cancelación >30 min OK");
})()
