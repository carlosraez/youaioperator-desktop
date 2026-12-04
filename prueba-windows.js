// Prueba en un Windows real (GitHub Actions): que el reconocimiento y el observador funcionan.
// Uso: node prueba-windows.js
const { reconocer } = require("./reconocer");

(async () => {
  const t = Date.now();
  const r = await reconocer({ idsExtension: [] });
  console.log(`Plataforma: ${r.plataforma} · ${r.totalProgramas} programas instalados · ${Date.now() - t} ms`);
  console.log("Programas reconocidos:", r.programas.map((p) => `${p.nombre}${p.ahora ? " (abierto)" : p.ultimo ? " (usado)" : ""}`).join(", ") || "ninguno");
  console.log("Navegadores:", JSON.stringify(r.navegadores));
  console.log("Carpetas:", r.carpetas.map((c) => `${c.nombre}: ${c.total} archivos`).join(" · "));
  if (process.platform === "win32" && r.totalProgramas === 0) { console.error("❌ No se ha podido leer la lista de programas de Windows"); process.exit(1); }
  console.log("✅ Reconocimiento OK");
})().catch((e) => { console.error("❌", e); process.exit(1); });
