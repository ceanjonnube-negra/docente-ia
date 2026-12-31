// scripts/verificar-borrador-vigente-planeacion.ts
//
// Selección determinista del borrador VIGENTE de planeación dentro del
// historial de la conversación actual (seleccionarBorradorVigente en
// lib/planeacion/extraerBorrador.ts), y el atajo determinista del
// servidor que lleva una orden inequívoca de aprobar directo a la
// aprobación sin pasar por el clasificador (clasificacionAprobarPlaneacion).
//
// Sin red, sin credenciales, sin llamar al modelo.
//
// Se ejecuta con `npx tsx scripts/verificar-borrador-vigente-planeacion.ts`.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { seleccionarBorradorVigente, MAXIMO_RESPUESTAS_DESPUES_DEL_BORRADOR, PREFIJO_CONFIRMACION_APROBACION } from '../lib/planeacion/extraerBorrador'

let fallos = 0
function verificar(condicion: boolean, mensaje: string) {
  if (condicion) {
    console.log(`✓ ${mensaje}`)
  } else {
    console.error(`✗ ${mensaje}`)
    fallos++
  }
}

function borrador(nombre: string, fechaFin = '2026-11-07'): string {
  return `📋 PLANEACIÓN DIDÁCTICA\n\nProyecto: ${nombre}\nDía 1…\n\n📎 RESUMEN PARA GUARDAR\nNombre: ${nombre}\nFecha de inicio: 2026-11-03\nFecha de fin: ${fechaFin}\n\n¿Deseas corregir algo o aprobarla para guardarla?`
}
const A = borrador('Los insectos')
const B = borrador('Las plantas de mi escuela')
const ERROR = 'No fue posible guardar la planeación en este momento. Intenta de nuevo en unos segundos.'
const SIN_BORRADOR = 'No encontré un borrador de planeación listo para guardar en esta conversación. ¿Quieres que prepare uno?'
const u = (content: string) => ({ role: 'user', content })
const a = (content: string) => ({ role: 'assistant', content })

function nombreDe(s: ReturnType<typeof seleccionarBorradorVigente>): string | null {
  return s.estado === 'listo' ? s.resumen.nombre : null
}

// 1. Borrador seguido de error.
{
  const s = seleccionarBorradorVigente([a(A), u('Apruébala'), a(ERROR)], 'Apruébala')
  verificar(nombreDe(s) === 'Los insectos', '1a. Borrador seguido de error de guardado: se recupera')
  verificar(s.estado === 'listo' && s.contenido === A, '1b. Se devuelve el contenido completo del turno del borrador (para Word/PDF)')
  verificar(nombreDe(seleccionarBorradorVigente([a(A), u('Apruébala'), a(ERROR), u('Apruébala'), a(SIN_BORRADOR)])) === 'Los insectos', '1c. Varios errores seguidos (incluido "No encontré un borrador…"): se recupera')
}

// 2. Borrador seguido de aclaración.
verificar(nombreDe(seleccionarBorradorVigente([a(A), u('¿Cuántos días son?'), a('Son 5 días efectivos.')])) === 'Los insectos', '2. Borrador seguido de aclaración: se recupera')

// 3. Dos borradores.
{
  const historial = [a(A), u('Mejor de plantas'), a(B), u('Apruébala'), a(ERROR)]
  verificar(nombreDe(seleccionarBorradorVigente(historial, 'Apruébala')) === 'Las plantas de mi escuela', '3a. Dos borradores: se elige el vigente (el más reciente)')
  verificar(nombreDe(seleccionarBorradorVigente(historial, 'Aprueba la planeación Las plantas de mi escuela')) === 'Las plantas de mi escuela', '3b. Referencia explícita al vigente: se acepta')
  const ref = seleccionarBorradorVigente(historial, 'Aprueba la planeación de los insectos')
  verificar(ref.estado === 'referencia_no_vigente' && ref.nombreVigente === 'Las plantas de mi escuela', '3c. Referencia explícita a un borrador anterior: no se aprueba ese ni el vigente')
  verificar(nombreDe(seleccionarBorradorVigente([a(A), u('ajústala'), a(borrador('Los insectos', '2026-11-10'))])) === 'Los insectos' && (seleccionarBorradorVigente([a(A), u('ajústala'), a(borrador('Los insectos', '2026-11-10'))]) as { resumen: { fechaFin: string } }).resumen.fechaFin === '2026-11-10', '3d. Dos versiones con el mismo nombre: se usa la última versión')
}

// 4. Borrador ya aprobado.
{
  const confirmacion = `${PREFIJO_CONFIRMACION_APROBACION}Los insectos para 5 días efectivos, del 2026-11-03 al 2026-11-07. Ya aparece en Planeación…`
  verificar(seleccionarBorradorVigente([a(A), u('Apruébala'), a(confirmacion)]).estado === 'ya_aprobado', '4a. Confirmación de aprobación después del borrador: ya aprobado')
  verificar(seleccionarBorradorVigente([a(A), u('Apruébala'), a(confirmacion), u('¿Y ahora?'), a('Puedes imprimir la hoja.')]).estado === 'ya_aprobado', '4b. Aunque haya mensajes después de la confirmación')
  verificar(nombreDe(seleccionarBorradorVigente([a(A), u('Apruébala'), a(confirmacion), u('Ahora una de plantas'), a(B)])) === 'Las plantas de mi escuela', '4c. Un borrador nuevo después de la aprobación sí es vigente')
  const ruta = readFileSync(join(__dirname, '..', 'app', 'api', 'chat', 'route.ts'), 'utf-8')
  verificar(ruta.includes('const mensajeVoz = `${PREFIJO_CONFIRMACION_APROBACION}${p.nombre}'), '4d. El servidor confirma la aprobación con el mismo prefijo que se reconoce')
}

// 5. Conversación sin borrador.
verificar(seleccionarBorradorVigente([]).estado === 'sin_borrador', '5a. Historial vacío: sin borrador')
verificar(seleccionarBorradorVigente([u('Hola'), a('Hola, ¿en qué te ayudo?')]).estado === 'sin_borrador', '5b. Conversación sin borrador')

// 6. Mensajes de otros documentos.
verificar(seleccionarBorradorVigente([a(A), u('Hazme un examen'), a('📝 EXAMEN DE CIENCIAS\n\n1. ¿Qué es un insecto?')]).estado === 'otro_documento', '6a. Otro documento después del borrador: no hay certeza')
verificar(nombreDe(seleccionarBorradorVigente([a('📝 EXAMEN DE CIENCIAS\n\n1. …'), u('Ahora la planeación'), a(A)])) === 'Los insectos', '6b. Otro documento ANTES del borrador no estorba')
verificar(seleccionarBorradorVigente([a('📝 EXAMEN DE CIENCIAS\n\n1. …')]).estado === 'sin_borrador', '6c. Solo otros documentos: sin borrador')

// 7. Referencias ambiguas y borrador incompleto.
{
  const vigenteLargo = borrador('Los insectos y su hábitat')
  const historial = [a(A), u('amplíala'), a(vigenteLargo)]
  verificar(nombreDe(seleccionarBorradorVigente(historial, 'Aprueba la planeación Los insectos y su hábitat')) === 'Los insectos y su hábitat', '7a. Nombrar el vigente aunque contenga el nombre de uno anterior: se acepta')
  verificar(seleccionarBorradorVigente(historial, 'Aprueba la de los insectos').estado === 'referencia_no_vigente', '7b. Nombre que coincide con uno anterior y no con el vigente: ambiguo, no se aprueba')
  verificar(seleccionarBorradorVigente([a(A), u('ajústala'), a('📋 PLANEACIÓN\n\n📎 RESUMEN PARA GUARDAR\nNombre: Los insectos\nFecha de inicio: 2026-11-03')]).estado === 'incompleto', '7c. Vigente incompleto: no se recurre a uno anterior completo')
}

// 8. Atajo determinista del servidor.
{
  const ruta = readFileSync(join(__dirname, '..', 'app', 'api', 'chat', 'route.ts'), 'utf-8')
  // Hito 2 (ciclo de vida): desde un prompt de edición, el detector se aplica
  // solo a la instrucción del docente (ordenAprobarDesdeEdicion), nunca al
  // texto del documento.
  verificar(/const ordenAprobarPlaneacion = esEdicionDocumento \? ordenAprobarEnEdicion : detectarAprobarPlaneacion\(/.test(ruta) && ruta.includes('const ordenAprobarEnEdicion = !!esEdicionDocumento && ordenAprobarDesdeEdicion('),
    '8a. El servidor usa el mismo detector que el cliente (en un prompt de edición, solo sobre la instrucción del docente)')
  verificar(ruta.includes('? clasificacionAprobarPlaneacion()') && /: await clasificarNivel0\(mensajeParaNivel0, sesion, compactarHistorialConReferente\(historialMensajes\.slice\(-4\), referente\), medirCliente\(client, telemetriaUso, 'clasificacion'\), cancelacion\.señal, referente \? describirDocumento\(referente\.texto\)/.test(ruta), '8b. Con orden detectada no se llama al clasificador; sin ella, igual que antes')
  verificar(ruta.includes("aprobarBorradorPlaneacion(supabaseUser, sesion, historialMensajes, esEdicionDocumento ? '' : String(mensaje ?? ''), conversacionAprobacion, supabaseRAG)"), '8c. La aprobación recibe el historial de esta conversación, el mensaje del docente y la conversación validada')
}

// 9. Un bloque antiguo no basta por sí solo.
{
  const intermedios = (n: number) => Array.from({ length: n }, (_, i) => [u(`pregunta ${i}`), a(`respuesta ${i}`)]).flat()
  verificar(nombreDe(seleccionarBorradorVigente([a(A), ...intermedios(MAXIMO_RESPUESTAS_DESPUES_DEL_BORRADOR)])) === 'Los insectos', `9a. Hasta ${MAXIMO_RESPUESTAS_DESPUES_DEL_BORRADOR} respuestas intermedias (error, reintento, aclaración): se recupera`)
  verificar(seleccionarBorradorVigente([a(A), ...intermedios(MAXIMO_RESPUESTAS_DESPUES_DEL_BORRADOR + 1)]).estado === 'no_reciente', '9b. Con más respuestas intermedias el bloque antiguo ya no autoriza guardar')
  verificar(seleccionarBorradorVigente([a(A), ...intermedios(10)], 'Aprueba la planeación Los insectos').estado === 'no_reciente', '9c. Ni siquiera nombrándolo explícitamente')
}

// 10. Sin datos de otras conversaciones.
{
  const aprobar = readFileSync(join(__dirname, '..', 'lib', 'planeacion', 'aprobarBorrador.ts'), 'utf-8')
  const extraer = readFileSync(join(__dirname, '..', 'lib', 'planeacion', 'extraerBorrador.ts'), 'utf-8')
  // La aprobación lee mensajes_chat SOLO para la identidad del borrador
  // (el id persistido del mensaje), nunca para elegir el borrador.
  const lecturasMensajes = aprobar.match(/\.from\('mensajes_chat'\)[\s\S]{0,40}\.select\('[^']*'\)/g) ?? []
  // Hito 2 (3a): la aprobación lee conversaciones_chat SOLO para saber si el borrador es un ajuste
  // de una planeación guardada (planeacion_activa), nunca para elegir el borrador.
  const lecturasConversacion = aprobar.match(/\.from\('conversaciones_chat'\)[\s\S]{0,40}\.select\('[^']*'\)/g) ?? []
  verificar(!/mensajes_chat|conversaciones_chat|conversacionId/.test(extraer)
    && lecturasConversacion.length === 1 && lecturasConversacion[0].endsWith(".select('planeacion_activa')") && aprobar.indexOf(".from('conversaciones_chat')") > aprobar.indexOf('async function esBorradorDeAjuste')
    && lecturasMensajes.length === 1 && lecturasMensajes[0].endsWith(".select('id')"),
    '10a. La selección del borrador usa solo el historial recibido; la aprobación lee de mensajes_chat únicamente el id (identidad) y de la conversación solo si el borrador es un ajuste')
  verificar(seleccionarBorradorVigente([u('Apruébala')]).estado === 'sin_borrador' && nombreDe(seleccionarBorradorVigente([a(A)])) === 'Los insectos', '10b. Función pura: el resultado depende solo del historial que se le pasa')
}

// 11. Un solo detector compartido entre cliente y servidor.
{
  const ruta = readFileSync(join(__dirname, '..', 'app', 'api', 'chat', 'route.ts'), 'utf-8')
  const servicio = readFileSync(join(__dirname, '..', 'lib', 'asistente', 'AsistenteService.ts'), 'utf-8')
  const importacion = "import { detectarAprobarPlaneacion } from '@/lib/planeacion/detectarAprobarPlaneacion'"
  verificar(ruta.includes(importacion) && servicio.includes(importacion), '11a. Servidor y cliente importan el mismo módulo del detector')
  verificar(!/apruebala|guardala/i.test(ruta + servicio), '11b. Ninguno de los dos define reglas propias de aprobación')
  verificar(ruta.includes('esBorradorPlaneacion(h.content)') && /hayBorradorPlaneacion: esBorradorPlaneacion\(documento\.texto\)/.test(servicio) && /hayBorradorPlaneacion: this\.mensajes\.some\(\(m\) => m\.rol === 'asistente' && esBorradorPlaneacion\(m\.texto\)\)/.test(servicio), '11c. Ambos usan la misma definición de "borrador de planeación" (esBorradorPlaneacion)')
}

async function main() {
  // El módulo crea su cliente al importarse; esta prueba nunca lo usa.
  process.env.ANTHROPIC_API_KEY ||= 'clave-ficticia'
  const { clasificacionAprobarPlaneacion } = await import('../lib/clasificadorNivel0')
  const c = clasificacionAprobarPlaneacion()
  verificar(c.intencion_principal === 'planeacion_generar' && c.accion_planeacion_generar === 'aprobar', '8d. La clasificación determinista va a la rama de aprobación')
  verificar(c.datos_faltantes.length === 0 && c.entidades_resueltas.alumno_ambiguo === false, '8e. Sin datos faltantes ni alumnos ambiguos que la desvíen')

  if (fallos > 0) {
    console.error(`${fallos} prueba(s) fallaron.`)
    process.exit(1)
  } else {
    console.log('Todas las pruebas pasaron.')
    process.exit(0)
  }
}

main()
