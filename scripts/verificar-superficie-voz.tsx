// Voz en vivo V2 — superficie de voz del AsistentePanel. Sin red, sin WebRTC
// real y sin IA: renderiza el componente real en cada estado y verifica la
// correspondencia de estados, la continuidad del orbe (mismas capas en todos
// los estados), la transcripción, los controles y su accesibilidad, la
// cápsula minimizada, que la animación use solo transform/opacity con
// transiciones cortas, el movimiento reducido, la lectura del nivel de audio
// (getStats, de solo lectura y con caída a la animación por estado), la
// integración con el panel y que un error real del motor de voz se muestre
// en la superficie sin guardarse como mensaje.
//   npx tsx scripts/verificar-superficie-voz.tsx

import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import SuperficieVoz, { estadoSuperficieVoz, type EstadoSuperficieVoz } from '../components/Asistente/SuperficieVoz'

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'anon-prueba'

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
const capas = (html: string) => [...html.matchAll(/<span class="(voz-[a-z-]+(?: voz-[a-z0-9-]+)?)"/g)].map((m) => m[1]).join(',')
const ESTADOS: EstadoSuperficieVoz[] = ['conectando', 'escuchando', 'pensando', 'hablando', 'error']

;(async () => {
  // 1. Estados.
  verificar(estadoSuperficieVoz({ modoVoz: false, estadoMotor: 'conectando', estadoEscucha: null }) === 'conectando'
    && estadoSuperficieVoz({ modoVoz: true, estadoMotor: 'activo', estadoEscucha: 'escuchando' }) === 'escuchando'
    && estadoSuperficieVoz({ modoVoz: true, estadoMotor: 'activo', estadoEscucha: 'pensando' }) === 'pensando'
    && estadoSuperficieVoz({ modoVoz: true, estadoMotor: 'activo', estadoEscucha: 'hablando' }) === 'hablando'
    && estadoSuperficieVoz({ modoVoz: true, estadoMotor: 'error', estadoEscucha: 'escuchando' }) === 'error',
  '1a. conectando / escuchando / pensando / hablando / error salen del mismo estado de voz (estadoMotor + estadoEscucha)')
  const etiquetas: Record<EstadoSuperficieVoz, string> = { conectando: 'Conectando', escuchando: 'Te escucho', pensando: 'Pensando', hablando: 'Hablando', error: 'Hubo un problema con la voz' }
  verificar(ESTADOS.every((e) => { const h = render(e); return h.includes(`voz-orbe voz-orbe-grande voz-${e}`) && h.includes(`>${etiquetas[e]}</p>`) }),
    '1b. Cada estado: su clase en el orbe y su texto visible («Te escucho», «Pensando», «Hablando», «Conectando», error)')
  const base = capas(render('escuchando'))
  verificar(base.split(',').length >= 12 && ESTADOS.every((e) => capas(render(e)) === base && capas(render(e, '', true)) === base),
    `1c. Continuidad: las mismas ${base.split(',').length} capas del orbe (aura, halos, ondas, órbita, núcleo, luces, profundidad, brillo) en todos los estados, ampliado y minimizado`)

  // 2. Transcripción.
  const conTexto = render('escuchando', 'Explícame cómo va mi grupo')
  verificar(conTexto.includes('voz-transcripcion voz-visible') && conTexto.includes('Explícame cómo va mi grupo') && conTexto.includes('line-clamp-2'),
    '2a. Escuchando: transcripción en vivo visible, máximo 2 líneas')
  const alPensar = render('pensando', 'Explícame cómo va mi grupo')
  verificar(!alPensar.includes('voz-visible') && alPensar.includes('class="voz-transcripcion '),
    '2b. Al confirmar el turno (Pensando) la transcripción se desvanece (opacidad), sin mover la superficie')
  verificar(!render('escuchando', '').includes('voz-visible'), '2c. Sin texto parcial no se muestra nada')

  // 3. Error.
  const error = render('error')
  verificar(error.includes('Hubo un problema con la voz') && error.includes('Puedes seguir hablando.') && error.includes('voz-visible') && error.includes('text-red-700'),
    '3. Error real: mensaje entendible y la indicación «Puedes seguir hablando.» (texto, no solo color)')

  // 4. Controles y accesibilidad.
  const ampliada = render('escuchando')
  verificar(ampliada.includes('aria-label="Terminar conversación por voz"') && ampliada.includes('aria-label="Minimizar conversación por voz"') && render('conectando').includes('aria-label="Cancelar conexión de voz"'),
    '4a. Controles con aria-label (Terminar, Minimizar; Cancelar mientras conecta)')
  verificar((ampliada.match(/<button /g) ?? []).length === 2 && (ampliada.match(/w-11 h-11/g) ?? []).length === 2 && !ampliada.includes('bg-gray-900') && !ampliada.includes('↑'),
    '4b. Solo dos controles discretos de 44 px (tamaño táctil); sin el botón negro grande y sin Enviar')
  verificar(ampliada.includes('aria-live="polite"') && ampliada.includes('aria-label="Conversación por voz"') && ampliada.includes('class="voz-orbe voz-orbe-grande voz-escuchando" aria-hidden="true"'),
    '4c. Estado anunciado con aria-live, región etiquetada y orbe decorativo oculto a lectores de pantalla')
  verificar(ampliada.includes('focus-visible:ring-2') && ampliada.includes('title="Terminar"') && ampliada.includes('title="Minimizar"'), '4d. Foco visible y título en los controles')

  // 5. Minimizada.
  const mini = render('pensando', '', true)
  verificar(mini.includes('aria-label="Ampliar conversación por voz"') && mini.includes('voz-orbe voz-orbe-mini voz-pensando') && mini.includes('>Pensando</span>') && mini.includes('aria-label="Terminar conversación por voz"') && mini.includes('aria-live="polite"'),
    '5a. Cápsula minimizada: mini orbe animado, estado, tocar = ampliar, detener accesible')
  verificar(mini.includes('rounded-full') && mini.includes('max-w-md') && mini.includes('safe-area-inset-bottom') && ampliada.includes('safe-area-inset-bottom'),
    '5b. Cápsula compacta con ancho máximo y área segura (ampliada y minimizada)')

  // 6. Animación, transiciones y movimiento reducido.
  const css = readFileSync('app/globals.css', 'utf-8')
  const bloque = css.slice(css.indexOf('/* Superficie de voz'))
  const keyframes = [...bloque.matchAll(/@keyframes (voz-[a-z-]+) \{([\s\S]*?)\n?\}\n/g)]
  const propiedades = new Set(keyframes.flatMap((k) => [...k[2].matchAll(/([a-z-]+):/g)].map((m) => m[1])))
  verificar(keyframes.length >= 7 && [...propiedades].every((p) => p === 'transform' || p === 'opacity'),
    `6a. ${keyframes.length} keyframes que animan solo transform/opacity (${[...propiedades].join(', ')}): amigables con el compositor`)
  const duraciones = [...bloque.matchAll(/--voz-t: (\d+)ms|transition: opacity (\d+)ms|voz-entra (\d+)ms|voz-sube (\d+)ms/g)].map((m) => Number(m.slice(1).find(Boolean)))
  verificar(duraciones.length >= 4 && duraciones.every((d) => d >= 150 && d <= 350), `6b. Transiciones entre estados de 150–350 ms (${duraciones.join(', ')} ms)`)
  verificar(/@media \(prefers-reduced-motion: reduce\) \{\s*\n\s*\.voz-orbe span, \.voz-entra, \.voz-sube \{ animation: none !important; \}\s*\n\s*\.voz-orbe \.voz-cuerpo, \.voz-orbe \.voz-reactivo \{ transform: none !important;/.test(bloque)
    && readFileSync('components/Asistente/SuperficieVoz.tsx', 'utf-8').includes("matchMedia?.('(prefers-reduced-motion: reduce)').matches) return"),
  '6c. prefers-reduced-motion: sin animaciones ni escalas, y sin lectura del nivel de audio; el estado sigue por texto y capas estáticas')
  verificar(bloque.includes('clamp(7.5rem, 21dvh, 10rem)') && !readFileSync('components/Asistente/SuperficieVoz.tsx', 'utf-8').includes('58vh'),
    '6d. Superficie adaptativa: orbe con clamp()/dvh y sin alto mínimo fijo de la hoja')

  // 7. Nivel de audio: getStats de solo lectura, con caída sin datos.
  const { MotorOpenAIRealtime } = await import('../lib/asistente/motores/motorOpenAIRealtime')
  const motor = new MotorOpenAIRealtime()
  const m = motor as unknown as Record<string, unknown>
  verificar(JSON.stringify(await motor.nivelesAudio()) === '{"entrada":null,"salida":null}', '7a. Sin conexión: nivel null (la superficie usa la animación por estado)')
  m.pc = { connectionState: 'connected', getStats: async () => new Map<string, unknown>([
    ['a', { type: 'media-source', kind: 'audio', audioLevel: 0.12 }],
    ['b', { type: 'inbound-rtp', kind: 'audio', audioLevel: 0.3 }],
    ['c', { type: 'outbound-rtp', kind: 'audio' }],
  ]) }
  verificar(JSON.stringify(await motor.nivelesAudio()) === '{"entrada":0.12,"salida":0.3}', '7b. Con soporte: micrófono (media-source) y reproducción (inbound-rtp)')
  m.pc = { connectionState: 'connected', getStats: async () => new Map([['a', { type: 'media-source', kind: 'audio' }]]) }
  const sinSoporte = await motor.nivelesAudio()
  m.pc = { connectionState: 'closed', getStats: async () => { throw new Error('no debe llamarse') } }
  verificar(sinSoporte.entrada === null && sinSoporte.salida === null && (await motor.nivelesAudio()).entrada === null,
    '7c. Navegador sin audioLevel o conexión cerrada: null, sin errores')
  const superficie = readFileSync('components/Asistente/SuperficieVoz.tsx', 'utf-8')
  verificar(!/new (webkit)?AudioContext|createAnalyser|getUserMedia/.test(superficie + readFileSync('lib/asistente/motores/motorOpenAIRealtime.ts', 'utf-8').slice(readFileSync('lib/asistente/motores/motorOpenAIRealtime.ts', 'utf-8').indexOf('async nivelesAudio'), readFileSync('lib/asistente/motores/motorOpenAIRealtime.ts', 'utf-8').indexOf('private async conectarWebRTC')))
    && superficie.includes("el.style.setProperty('--voz-nivel'") && superficie.includes('LECTURAS_SIN_DATO_MAX = 20'),
  '7d. Sin AudioContext ni micrófono adicional; el nivel se escribe como variable CSS (sin re-render) y deja de leerse si el navegador no lo reporta')

  // 8. Rendimiento e integración con el panel y el servicio.
  verificar(superficie.includes('const Orbe = memo(') && superficie.includes('const Transcripcion = memo('), '8a. Orbe y transcripción memorizados: la transcripción parcial no vuelve a renderizar el orbe')
  const panel = readFileSync('components/Asistente/AsistentePanel.tsx', 'utf-8')
  verificar(panel.includes("const vozActiva = asistente.modoVoz || asistente.estadoMotor === 'conectando'") && panel.includes('{vozActiva && !vozMinimizada && (') && panel.includes('{vozActiva && vozMinimizada && (') && panel.includes('{!vozActiva && (\n        <div className="flex gap-2 items-center">'),
    '8b. Panel: la superficie aparece al activar la voz; el compositor y Enviar se ocultan; minimizada ocupa su lugar')
  verificar((panel.match(/onTerminar=\{toggleModoVoz\}/g) ?? []).length === 2 && (panel.match(/leerNivel=\{asistente\.nivelAudioVoz\}/g) ?? []).length === 2
    && panel.includes('onMinimizar={() => setVozMinimizada(true)}') && panel.includes('onExpandir={() => setVozMinimizada(false)}') && panel.includes('else { setVozMinimizada(false); asistente.activarModoVoz() }'),
  '8c. Minimizar/ampliar es estado local del panel (no toca la sesión); Terminar usa el flujo de siempre; la voz se abre ampliada')
  const servicio = readFileSync('lib/asistente/AsistenteService.ts', 'utf-8')
  verificar(servicio.includes('nivelAudioVoz = (): Promise<') && readFileSync('lib/asistente/hooks.ts', 'utf-8').includes('nivelAudioVoz: AsistenteService.nivelAudioVoz,'),
    '8d. nivelAudioVoz es una función estable del servicio (la lectura no se reinicia en cada render)')
  verificar(/if \(this\.modoVoz && evento\.mensaje === MENSAJE_ERROR_VOZ\) \{\s*\n\s*this\.estadoMotor = 'error'\s*\n\s*this\.estadoEscucha = 'escuchando'\s*\n\s*this\.notificar\(\)\s*\n\s*break/.test(servicio)
    && servicio.includes("if (this.modoVoz && this.estadoMotor === 'error' && evento.estado !== 'escuchando') this.estadoMotor = 'activo'"),
  '8e. Error real del motor de voz: en la superficie, sin agregarse al historial; el siguiente turno lo limpia')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
