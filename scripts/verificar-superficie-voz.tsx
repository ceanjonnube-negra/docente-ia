// Voz en vivo V1 — superficie de voz del AsistentePanel. Sin red, sin WebRTC y
// sin IA: renderiza el componente real en cada estado, verifica la
// correspondencia de estados, la integración con el panel (el compositor y
// «Enviar» se ocultan; minimizada ocupa el lugar del compositor; Terminar usa
// el mismo flujo de siempre), el movimiento reducido y que un error real del
// motor de voz se muestre en la superficie sin guardarse como mensaje.
//   npx tsx scripts/verificar-superficie-voz.tsx

import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import SuperficieVoz, { estadoSuperficieVoz, type EstadoSuperficieVoz } from '../components/Asistente/SuperficieVoz'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

const nada = () => {}
const render = (estado: EstadoSuperficieVoz, transcripcion = '', minimizada = false) =>
  renderToStaticMarkup(<SuperficieVoz estado={estado} transcripcion={transcripcion} minimizada={minimizada} onMinimizar={nada} onExpandir={nada} onTerminar={nada} />)

// 1. Correspondencia con la máquina de estados existente.
verificar(estadoSuperficieVoz({ modoVoz: false, estadoMotor: 'conectando', estadoEscucha: null }) === 'conectando'
  && estadoSuperficieVoz({ modoVoz: true, estadoMotor: 'activo', estadoEscucha: 'escuchando' }) === 'escuchando'
  && estadoSuperficieVoz({ modoVoz: true, estadoMotor: 'activo', estadoEscucha: 'pensando' }) === 'pensando'
  && estadoSuperficieVoz({ modoVoz: true, estadoMotor: 'activo', estadoEscucha: 'hablando' }) === 'hablando'
  && estadoSuperficieVoz({ modoVoz: true, estadoMotor: 'error', estadoEscucha: 'escuchando' }) === 'error',
'1. conectando / escuchando / pensando / hablando / error salen del mismo estado de voz (estadoMotor + estadoEscucha)')

// 2. Etiqueta, orbe por estado y transcripción.
const escuchando = render('escuchando', 'Hazme una actividad de matemáticas')
verificar(escuchando.includes('Te escucho') && escuchando.includes('voz-orbe voz-orbe-grande voz-escuchando') && escuchando.includes('Hazme una actividad de matemáticas') && escuchando.includes('line-clamp-3'),
  '2a. Escuchando: «Te escucho», orbe animado y transcripción en vivo de hasta 3 líneas')
const pensando = render('pensando', 'texto que ya se envió')
verificar(pensando.includes('Pensando') && pensando.includes('voz-pensando') && !pensando.includes('texto que ya se envió'), '2b. Pensando: animación propia y sin transcripción (el turno ya es un mensaje del Chat)')
verificar(render('hablando').includes('Hablando') && render('hablando').includes('voz-hablando'), '2c. Hablando: animación más activa')
const error = render('error')
verificar(error.includes('Algo falló con la voz. Puedes seguir hablando.') && error.includes('voz-error'), '2d. Error real: mensaje entendible en la superficie')

// 3. Controles y accesibilidad.
verificar(escuchando.includes('aria-label="Terminar conversación por voz"') && escuchando.includes('aria-label="Minimizar conversación por voz"') && !escuchando.includes('↑') && escuchando.includes('aria-live="polite"')
  && render('conectando').includes('aria-label="Cancelar conexión de voz"'),
'3a. Botones con aria-label (Terminar, Minimizar; Cancelar mientras conecta), estado anunciado con aria-live y sin botón Enviar')
const mini = render('escuchando', '', true)
verificar(mini.includes('aria-label="Ampliar conversación por voz"') && mini.includes('voz-orbe-mini') && mini.includes('Terminar'), '3b. Minimizada: barra compacta con orbe pequeño, Ampliar y Terminar')
verificar(escuchando.includes('safe-area-inset-bottom') && mini.includes('safe-area-inset-bottom'), '3c. Respeta el área segura inferior del iPhone')

// 4. Movimiento reducido.
const css = readFileSync('app/globals.css', 'utf-8')
verificar(/@media \(prefers-reduced-motion: reduce\) \{\s*\n\s*\.voz-nucleo, \.voz-onda \{ animation: none !important; \}/.test(css) && ['voz-respira', 'voz-forma', 'voz-pulso', 'voz-onda', 'voz-gira'].every((k) => css.includes(`@keyframes ${k}`)),
  '4. prefers-reduced-motion deja el orbe sin animación (solo CSS, sin canvas ni librerías)')

// 5. Integración con el panel y el servicio.
const panel = readFileSync('components/Asistente/AsistentePanel.tsx', 'utf-8')
verificar(panel.includes("const vozActiva = asistente.modoVoz || asistente.estadoMotor === 'conectando'") && panel.includes('{vozActiva && !vozMinimizada && (') && panel.includes('{vozActiva && vozMinimizada && (') && panel.includes('{!vozActiva && (\n        <div className="flex gap-2 items-center">'),
  '5a. Panel: la superficie aparece al activar la voz; el compositor y Enviar se ocultan; minimizada ocupa su lugar')
verificar((panel.match(/onTerminar=\{toggleModoVoz\}/g) ?? []).length === 2 && panel.includes("else { setVozMinimizada(false); asistente.activarModoVoz() }"),
  '5b. Terminar usa el mismo flujo de siempre (cancelar conexión o desactivar voz) y la voz se abre ampliada')
const servicio = readFileSync('lib/asistente/AsistenteService.ts', 'utf-8')
verificar(/if \(this\.modoVoz && evento\.mensaje === MENSAJE_ERROR_VOZ\) \{\s*\n\s*this\.estadoMotor = 'error'\s*\n\s*this\.estadoEscucha = 'escuchando'\s*\n\s*this\.notificar\(\)\s*\n\s*break/.test(servicio)
  && servicio.indexOf('evento.mensaje === MENSAJE_ERROR_VOZ') < servicio.indexOf("this.mensajes = [...this.mensajes, { id: nuevoId(), rol: 'asistente', texto: evento.mensaje"),
  '5c. Error real del motor de voz: estado de error en la superficie, la sesión sigue escuchando y no se agrega al historial')
verificar(servicio.includes("if (this.modoVoz && this.estadoMotor === 'error' && evento.estado !== 'escuchando') this.estadoMotor = 'activo'"), '5d. El siguiente turno (pensando/hablando) limpia el estado de error')

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
process.exit(fallos ? 1 : 0)
