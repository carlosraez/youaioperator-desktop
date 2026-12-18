const assert = require("node:assert/strict");
const {firma,regionVisible} = require("../executor/pantallas");
const pantalla = (id,x,y,width,height,scaleFactor) => ({id,bounds:{x,y,width,height},scaleFactor});
const mapa=[pantalla(1,0,0,1440,900,2),pantalla(2,-1920,0,1920,1080,1),pantalla(3,0,-1080,1920,1080,1)];
const region = (pos,tam) => regionVisible({pos,tam},mapa);
assert.equal(region([0,0],[1440,900]).escala,2);
assert.equal(region([-1900,30],[1600,900]).monitor,2);
assert.equal(region([12,-1000],[990,700]).monitor,3);
assert.deepEqual(region([-100,0],[900,600]).tam,[800,600]);
assert.equal(region([-850,80],[900,600]).parcial,true);
assert.throws(()=>region([0,0],[1600,36]));
assert.throws(()=>region([5000,0],[900,500]));
assert.notEqual(firma(mapa),firma(mapa.slice(1)));
assert.notEqual(firma(mapa),firma([{...mapa[0],scaleFactor:1},...mapa.slice(1)]));
assert.equal(firma(mapa),firma(mapa.slice().reverse()));
console.log('10 comprobaciones OK');
assert.throws(()=>region([0,0],[1470,154]));
const fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(require.resolve('../executor/mac.js'),'utf8');
const selector=src.slice(src.indexOf('  const geometria'),src.indexOf('  const porRuta'));
const ax=(w,h)=>({size:()=>[w,h],position:()=>[0,0],name:()=>'ContaGest'});
const sim=(alto,conChrome,otra=true)=>vm.runInNewContext(selector+';geometria(p)',{
  p:{frontmost:()=>true,name:()=>'Google Chrome',windows:()=>[ax(1470,alto),...(otra?[ax(1470,801)]:[])]},
  Application:()=>conChrome?{windows:[{bounds:()=>({x:-1470,y:0,width:1470,height:801}),activeTab:{title:()=>'ContaGest'},id:()=>99}]}:null,
  alFrente:()=>{},seguro:(f,d)=>{try{return f()}catch{return d}}
});
for (const h of [33,154]){
  assert.equal(sim(h,true).pos[0],-1470);
  assert.equal(sim(h,false).tam[1],801);
  assert.throws(()=>sim(h,false,false));
}
console.log('OK: Chrome, AX alternativo y rechazo de franjas de 36 y 168 px');
