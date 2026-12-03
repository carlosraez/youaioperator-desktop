# DropRAG Desktop

Agente de DropRAG que hace tareas en los programas de Windows (Excel, Word, correo,
programa de gestión…). Usa el mismo "cerebro" que la extensión de Chrome:
la Cloud Function `agenteNavegadorPaso`, llamada con `entorno: "escritorio"`.

## Cómo funciona
1. El usuario escribe la tarea en la ventana de DropRAG Desktop (a la derecha de la pantalla).
2. La app manda la conversación a `agenteNavegadorPaso` (GPT-6 Luna en Azure UE).
3. El modelo pide acciones: `listar_ventanas`, `abrir_programa`, `leer_ventana`, `clic`, `escribir`, `pulsar_tecla`…
4. `executor/uia.ps1` (PowerShell + UI Automation de Windows) las hace y devuelve el texto de la ventana.
5. El agente vuelve a leer la ventana después de cada acción para comprobar el resultado, y repite hasta terminar.

## Seguridad (en código, `executor/index.js`)
- Bloqueado siempre: pagos, ventanas de banca, campos de contraseña/tarjeta/IBAN, consolas (cmd, PowerShell) y scripts.
- Pide permiso: botones de enviar, registrar, presentar, borrar, firmar o publicar, y Alt+F4.
- Nunca toca su propia ventana.
- Límites diarios por usuario y registro de uso en `agentUsage` (campo `entorno: "escritorio"`).

## Probar
1. Desplegar el cambio del servidor (una vez):
   `cd functions && npm run build && firebase deploy --only functions:agenteNavegadorPaso`
2. En el ordenador Windows:
   `cd desktop && npm install && npm start`
3. Entrar con una cuenta de DropRAG y pedir, por ejemplo:
   "Abre el Bloc de notas, escribe 'Hola desde DropRAG' y guárdalo en el Escritorio como prueba.txt".

En Mac la app arranca y el chat funciona, pero el control de programas solo existe en Windows.

## Crear el instalador (.exe)
`npm run dist:win` → `desktop/dist/DropRAG Desktop Setup x.y.z.exe`
