// lib/presentacion/bloqueModelo.ts
//
// Bloque visual que el modelo escribe al final de su respuesta en un turno
// candidato (instruccionesModelo.ts):
//   <<<VISUAL
//   {"tipo":"mapa_conceptual","titulo":"…","descripcion":"…","ejemplo":false,"datos":{…}}
//   VISUAL>>>
//
// FiltroBloqueVisual retira el bloque del stream SIEMPRE (completo, parcial,
// inválido o truncado): nunca llega a la pantalla ni al texto guardado, en
// ningún turno. El texto antes y después del bloque se conserva. Solo en un
// turno candidato el servidor convierte el bloque en una presentación con
// crearPresentacionDelModelo (procedencia elaborada por el asistente o
// ejemplo didáctico, nunca datos internos). Si algo falla, queda el texto.

import { LIMITES_PRESENTACION, type Presentacion, type TipoPresentacion } from './contrato'
import { crearPresentacionDelModelo, type ContenidoNuevaPresentacion } from './emision'

export const INICIO_BLOQUE_VISUAL = '<<<VISUAL'
export const FIN_BLOQUE_VISUAL = 'VISUAL>>>'
// Tamaño máximo del bloque crudo (un visual válido cabe de sobra).
const MAXIMO_BLOQUE = LIMITES_PRESENTACION.bytesPorPresentacion * 2
// Cercas de código que el modelo podría poner alrededor del bloque.
const CERCA_ANTES = /\n?```[a-z]*\s*$/i
const CERCA_DESPUES = /^\s*```/

export class FiltroBloqueVisual {
  private pendiente = ''
  private dentro = false
  private bloque = ''
  private completo: string | null = null
  private descartado = false
  private tragarCerca = false

  // Texto visible de este fragmento (sin el bloque).
  agregar(fragmento: string): string {
    let texto = this.pendiente + fragmento
    this.pendiente = ''
    let salida = ''
    while (texto) {
      if (this.dentro) {
        const fin = texto.indexOf(FIN_BLOQUE_VISUAL)
        if (fin === -1) {
          this.bloque += texto
          if (this.bloque.length > MAXIMO_BLOQUE) { this.descartado = true; this.bloque = '' }
          // Conserva un posible inicio del cierre partido entre fragmentos.
          const retener = Math.min(FIN_BLOQUE_VISUAL.length - 1, this.bloque.length)
          this.pendiente = this.bloque.slice(this.bloque.length - retener)
          this.bloque = this.bloque.slice(0, this.bloque.length - retener)
          return salida
        }
        this.bloque += texto.slice(0, fin)
        // Solo el primer bloque completo cuenta; cualquier otro se descarta.
        if (this.completo === null && !this.descartado) this.completo = this.bloque.trim()
        this.bloque = ''
        this.dentro = false
        this.tragarCerca = true
        texto = texto.slice(fin + FIN_BLOQUE_VISUAL.length)
        continue
      }
      if (this.tragarCerca) {
        // Espera hasta saber si sigue una cerca de cierre partida («\n``»).
        if (/^\s*`{0,2}$/.test(texto)) { this.pendiente = texto; return salida }
        texto = texto.replace(CERCA_DESPUES, '')
        this.tragarCerca = false
      }
      const inicio = texto.indexOf(INICIO_BLOQUE_VISUAL)
      if (inicio === -1) {
        // Retiene un posible inicio del bloque partido entre fragmentos, con
        // la cerca de código que pudiera precederlo («```json\n<<<VI»).
        let retenido = 0
        for (let n = Math.min(INICIO_BLOQUE_VISUAL.length - 1, texto.length); n > 0; n--) {
          if (INICIO_BLOQUE_VISUAL.startsWith(texto.slice(-n))) { retenido = n; break }
        }
        const cerca = /(?:```[a-z]*\s*|`{1,2})$/i.exec(texto.slice(0, texto.length - retenido))
        if (cerca) retenido = texto.length - cerca.index
        salida += retenido ? texto.slice(0, -retenido) : texto
        this.pendiente = retenido ? texto.slice(-retenido) : ''
        return salida
      }
      salida += texto.slice(0, inicio).replace(CERCA_ANTES, '')
      this.dentro = true
      texto = texto.slice(inicio + INICIO_BLOQUE_VISUAL.length)
    }
    return salida
  }

  // Fin del stream: el texto retenido que no era bloque; un bloque abierto
  // (truncado) se descarta.
  cerrar(): string {
    const resto = this.dentro ? '' : this.tragarCerca ? this.pendiente.replace(CERCA_DESPUES, '') : this.pendiente
    this.pendiente = ''
    this.dentro = false
    return resto
  }

  // Contenido del primer bloque completo (null si no hubo o se truncó).
  bloqueCompleto(): string | null {
    return this.completo
  }
}

const TIPOS_DEL_MODELO: readonly TipoPresentacion[] = ['mapa_conceptual', 'linea_tiempo', 'tabla']
export type ResultadoBloque = { ok: true; presentacion: Presentacion } | { ok: false; motivo: string }

// Convierte el bloque en una presentación del asistente. Solo toma los campos
// conocidos; la identidad y la procedencia las fija el servidor.
export function presentacionDeBloqueModelo(bloque: string, fuentes: readonly { tipo: string }[]): ResultadoBloque {
  let json: unknown
  try { json = JSON.parse(bloque) } catch { return { ok: false, motivo: 'JSON inválido' } }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { ok: false, motivo: 'no es un objeto' }
  const o = json as Record<string, unknown>
  if (typeof o.tipo !== 'string' || !(TIPOS_DEL_MODELO as readonly string[]).includes(o.tipo)) return { ok: false, motivo: 'tipo no permitido' }
  const entrada = {
    tipo: o.tipo as TipoPresentacion,
    contenido: { titulo: o.titulo, descripcion: o.descripcion },
    datos: o.datos,
  } as unknown as ContenidoNuevaPresentacion<TipoPresentacion>
  const r = crearPresentacionDelModelo(entrada, o.ejemplo === true ? 'ejemplo_didactico' : 'contenido_generado', fuentes)
  return r.ok ? { ok: true, presentacion: r.valor } : { ok: false, motivo: r.motivo }
}
