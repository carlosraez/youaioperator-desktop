// 🍎 Firma de la app de Mac (sin cuenta de desarrollador de Apple).
// Sin esto, electron-builder deja la firma del binario de Electron ROTA y macOS dice que la app «está dañada».
//
// Con el certificado propio y FIJO «YouAI Operator Firma» (en ~/.youai-firma/, fuera del repo):
// todas las versiones tienen la misma identidad, así que macOS (Accesibilidad, Grabación de pantalla, Micrófono)
// las reconoce como la misma app y el cliente NO tiene que volver a dar los permisos en cada actualización.
// Si el certificado no está en este Mac, se cae a firma «ad hoc» (funciona, pero cada versión pide los permisos otra vez).
//
// ⚠️ Haz copia de ~/.youai-firma/: si se pierde, la siguiente versión vuelve a pedir los permisos a todos los clientes.
// Cuando haya cuenta de Apple Developer: poner mac.identity con el Developer ID y notarizar (quita el aviso de
// «desarrollador no verificado» al abrirla por primera vez).
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CARPETA = process.env.YOUAI_FIRMA_DIR || path.join(os.homedir(), ".youai-firma");
const LLAVERO = path.join(CARPETA, "youai-firma.keychain-db");
const IDENTIDAD = "YouAI Operator Firma";

exports.default = async function firmarMac(context) {
  if (context.electronPlatformName !== "darwin") return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  let firma = ["--sign", "-"];
  if (fs.existsSync(LLAVERO) && fs.existsSync(path.join(CARPETA, "clave-llavero"))) {
    const clave = fs.readFileSync(path.join(CARPETA, "clave-llavero"), "utf8").trim();
    execFileSync("security", ["unlock-keychain", "-p", clave, LLAVERO]);
    firma = ["--sign", IDENTIDAD];
    console.log(`  • firma fija «${IDENTIDAD}»: ${app}`);
  } else {
    console.warn(`  ⚠️ No está el certificado en ${CARPETA}: firma ad hoc (los clientes tendrán que dar los permisos otra vez)`);
  }
  // codesign solo encuentra la identidad si el llavero está en la lista de búsqueda: se añade mientras firma y se deja como estaba
  const lista = execFileSync("security", ["list-keychains", "-d", "user"], { encoding: "utf8" }).split("\n").map((l) => l.trim().replace(/^"|"$/g, "")).filter(Boolean);
  if (firma[1] !== "-") execFileSync("security", ["list-keychains", "-d", "user", "-s", ...lista, LLAVERO]);
  try {
    execFileSync("codesign", ["--force", "--deep", ...firma, app], { stdio: "inherit" });
    execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
  } finally {
    if (firma[1] !== "-") execFileSync("security", ["list-keychains", "-d", "user", "-s", ...lista]);
  }
};
