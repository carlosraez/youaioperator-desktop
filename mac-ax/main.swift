// ═══════════════════════════════════════════════════════════════════════════
// YouAI Operator — «ojos» nativos del Mac
// Lee la ventana de un programa de una vez con la API de Accesibilidad de macOS
// (mucho más rápido que AppleScript, que pregunta elemento por elemento).
//   youai-ax leer <pid> [buscar]   → JSON { titulo, proceso, items: [{ruta, rol, nombre, valor, password}], cortado }
// Las rutas son índices de hijos (AXChildren), los mismos que usa System Events (uiElements).
// ═══════════════════════════════════════════════════════════════════════════
import Cocoa
import ApplicationServices

let INTER: Set<String> = ["AXButton", "AXTextField", "AXTextArea", "AXSecureTextField", "AXComboBox", "AXPopUpButton", "AXCheckBox",
  "AXRadioButton", "AXMenuButton", "AXMenuItem", "AXLink", "AXCell", "AXRow", "AXTab", "AXSlider", "AXIncrementor", "AXSearchField"]
let HOJAS: Set<String> = ["AXStaticText", "AXButton", "AXTextField", "AXSecureTextField", "AXTextArea", "AXPopUpButton", "AXCheckBox", "AXRadioButton"]
let ATRS: [CFString] = [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXEnabledAttribute].map { $0 as CFString }

func salir(_ o: Any) -> Never {
  if let d = try? JSONSerialization.data(withJSONObject: o, options: []), let s = String(data: d, encoding: .utf8) { print(s) }
  exit(0)
}
func error(_ m: String) -> Never {
  FileHandle.standardError.write(m.data(using: .utf8)!)
  exit(1)
}
func quitar(_ t: String) -> String {
  t.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "es_ES"))
}
func texto(_ v: AnyObject?) -> String {
  if let s = v as? String { return s }
  if let n = v as? NSNumber { return n.stringValue }
  return ""
}
func limpio(_ s: String, _ max: Int) -> String {
  let t = s.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
  return t.count > max ? String(t.prefix(max)) : t
}

let args = CommandLine.arguments
guard args.count >= 3, args[1] == "leer", let pid = Int32(args[2]) else { error("uso: youai-ax leer <pid> [buscar]") }
if !AXIsProcessTrusted() { error("assistive access not allowed (-25211)") }
let buscar = args.count >= 4 ? quitar(args[3]).trimmingCharacters(in: .whitespaces) : ""

let app = AXUIElementCreateApplication(pid)
AXUIElementSetMessagingTimeout(app, 1.0)
var vs: AnyObject?
guard AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &vs) == .success, let ventanas = vs as? [AXUIElement], let w = ventanas.first else {
  error("SIN_VENTANAS")
}
var tv: AnyObject?
AXUIElementCopyAttributeValue(w, kAXTitleAttribute as CFString, &tv)
let titulo = texto(tv)

var items: [[String: Any]] = []
var visitados = 0
var cortado = false
let t0 = Date()
let TOPE = 5.0, MAX_HIJOS = 40
let maxItems = buscar.isEmpty ? 320 : 30

func recorrer(_ el: AXUIElement, _ ruta: [Int], _ prof: Int) {
  if prof > 14 || items.count > maxItems || visitados > 4000 { return }
  if Date().timeIntervalSince(t0) > TOPE { cortado = true; return }
  var hv: AnyObject?
  guard AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &hv) == .success, var hijos = hv as? [AXUIElement], !hijos.isEmpty else { return }
  let total = hijos.count
  if buscar.isEmpty && Double(total) > Double(MAX_HIJOS) * 1.5 {
    hijos = Array(hijos.prefix(MAX_HIJOS))
    items.append(["ruta": NSNull(), "rol": "AXStaticText", "nombre": "(lista larga: \(total) elementos; se muestran los \(MAX_HIJOS) primeros — usa el buscador del programa para encontrar uno concreto)"])
  }
  visitados += hijos.count
  for (i, h) in hijos.enumerated() {
    if items.count > maxItems { return }
    // Todos los datos de un elemento en UNA sola pregunta al programa
    var vals: CFArray?
    AXUIElementCopyMultipleAttributeValues(h, ATRS as CFArray, AXCopyMultipleAttributeOptions(rawValue: 0), &vals)
    let a = (vals as? [AnyObject]) ?? []
    // Un atributo que el elemento no tiene llega como un AXValue de error: se ignora
    func v(_ k: Int) -> AnyObject? {
      guard k < a.count else { return nil }
      let x = a[k]
      return CFGetTypeID(x) == AXValueGetTypeID() ? nil : x
    }
    let rol = texto(v(0)), sub = texto(v(1))
    let nombre = limpio(texto(v(2)).isEmpty ? texto(v(3)) : texto(v(2)), 120)
    let valor = texto(v(4))
    let activo = (v(5) as? NSNumber)?.boolValue ?? true
    let password = rol == "AXSecureTextField" || sub == "AXSecureTextField"
    let rr = ruta + [i]
    let encaja = buscar.isEmpty || quitar(nombre + " " + valor).contains(buscar)
    if encaja {
      if INTER.contains(rol) && activo {
        let max = rol == "AXTextArea" ? 6000 : 300
        items.append(["ruta": rr, "rol": rol, "nombre": nombre, "valor": password ? "" : String(valor.prefix(max)), "password": password])
      } else if (rol == "AXStaticText" || rol == "AXHeading") && !(valor.isEmpty && nombre.isEmpty) {
        items.append(["ruta": NSNull(), "rol": rol, "nombre": limpio(valor.isEmpty ? nombre : valor, 300)])
      }
    }
    if !HOJAS.contains(rol) { recorrer(h, rr, prof + 1) }
  }
}
recorrer(w, [], 0)
var pn = ""
if let ra = NSRunningApplication(processIdentifier: pid) { pn = ra.localizedName ?? "" }
salir(["titulo": titulo, "proceso": pn, "items": items, "cortado": cortado])
