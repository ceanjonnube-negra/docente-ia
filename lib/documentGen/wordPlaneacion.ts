// lib/documentGen/wordPlaneacion.ts
//
// Word de una planeación didáctica con la MISMA maqueta semántica
// (maquetaDocumento.ts) y el mismo estilo (estiloDocumento.ts) que el PDF.
// Word pagina por sí mismo: aquí solo se declaran las reglas nativas
// (keepNext, keepLines, widowControl, filas que no se parten), así el
// documento sigue siendo completamente editable. Contenido canónico
// íntegro; datos institucionales, versión y firma solo si existen.

import { AlignmentType, BorderStyle, Document, ExternalHyperlink, Paragraph, ShadingType, Table, TabStopType, TextRun } from 'docx'
import { construirMaqueta, versionDeMaqueta, type BloqueMaqueta } from './maquetaDocumento'
import { ESPACIOS, HEX, NIVELES_COMPACTACION, TIPOGRAFIA } from './estiloDocumento'
import { FUENTE, VINETAS, bordeAcento, documentoWord, panelWord, real, run, tam, tw, type Run } from './wordBase'
import type { EncabezadoDocumento } from './encabezadoDocumento'
import { bloquesDeAnexo, type AnexoDocente } from './anexoDocente'

// Word pagina por sí mismo (no puede elegir nivel como el PDF): usa el
// nivel compacto intermedio del estilo compartido. El interlineado se
// convierte a la línea sencilla de Arial (≈1.15 × tamaño).
const NIVEL = NIVELES_COMPACTACION[2]
const INTERLINEADO = Math.round((NIVEL.interlineado / 1.15) * 240)
const esc = (e: { antes: number; despues: number }) => ({ antes: e.antes * NIVEL.espacios, despues: e.despues * NIVEL.espacios })
const SANGRIA_SESION = tw(12)

// anexo: fuentes y avisos del documento (anexoDocente.ts), al final.
export function construirWordPlaneacion(texto: string, enc: EncabezadoDocumento, conFirma: boolean, anexo: AnexoDocente | null = null): Document {
  const contenido = construirMaqueta(texto)
  const version = versionDeMaqueta(contenido)
  const bloques = [...contenido, ...bloquesDeAnexo(anexo)]
  const docente = real(enc.docente, 'Docente')

  const cuerpo: (Paragraph | Table)[] = []
  const espacio = (e: { antes: number; despues: number }) => ({ before: tw(esc(e).antes), after: tw(esc(e).despues), line: INTERLINEADO })

  // Indicadores: el título viaja con el primero y los dos últimos con la
  // firma; los de en medio pueden repartirse entre páginas (ninguno se
  // parte), así no quedan grandes huecos.
  let enIndicadores = false
  const ultimoNumerado = bloques.map((b) => b.tipo).lastIndexOf('numerado')
  // El último bloque de contenido va unido a la firma.
  let unirConFirma = false

  const parrafo = (runs: Run[], o: { espacio: { antes: number; despues: number }; sangria?: number; colgante?: number; unir?: boolean; sinPartir?: boolean; centrado?: boolean; borde?: 'sesion' | 'seccion' | 'evaluacion'; vineta?: boolean }) =>
    new Paragraph({
      children: runs.map(run),
      spacing: espacio(o.espacio),
      alignment: o.centrado ? AlignmentType.CENTER : AlignmentType.LEFT,
      indent: o.sangria || o.colgante ? { left: (o.sangria ?? 0) + (o.colgante ?? 0), hanging: o.colgante } : undefined,
      keepNext: o.unir || unirConFirma,
      keepLines: o.sinPartir,
      widowControl: true,
      numbering: o.vineta ? { reference: VINETAS, level: 0 } : undefined,
      border:
        o.borde === 'sesion' ? { left: bordeAcento }
        : o.borde === 'seccion' ? { bottom: { style: BorderStyle.SINGLE, size: 6, color: HEX.acentoClaro, space: 3 } }
        : o.borde === 'evaluacion' ? { left: { ...bordeAcento, size: 12, space: 6 } }
        : undefined,
      shading: o.borde === 'evaluacion' ? { type: ShadingType.CLEAR, color: 'auto', fill: HEX.fondoEvaluacion } : undefined,
    })

  // Indicador que debe ir con el siguiente: el primero (con el título ya
  // unido) y los que preceden a la firma (penúltimo y último, más la nota).
  const numeradoUnido = (i: number) => {
    const primero = bloques[i - 1]?.tipo === 'seccion'
    const cercaDelFinal = conFirma && i >= ultimoNumerado - 1 && bloques.slice(i + 1).every((x) => x.tipo === 'numerado' || x.tipo === 'nota')
    return primero || cercaDelFinal
  }

  bloques.forEach((b, i) => {
    if (b.tipo === 'seccion') enIndicadores = bloques[i + 1]?.tipo === 'numerado'
    else if (b.tipo !== 'numerado' && b.tipo !== 'nota') enIndicadores = false
    unirConFirma = conFirma && i === bloques.length - 1
    agregar(b, i)
  })

  function agregar(b: BloqueMaqueta, i: number) {
    switch (b.tipo) {
      case 'titulo':
        cuerpo.push(parrafo([{ texto: b.texto, negrita: true, color: HEX.titulo, tamano: TIPOGRAFIA.titulo }], { espacio: ESPACIOS.titulo, centrado: true, unir: true }))
        break
      case 'dato':
        if (bloques[i - 1]?.tipo !== 'dato') {
          const datos: { etiqueta: string; valor: string }[] = []
          for (let j = i; bloques[j]?.tipo === 'dato'; j++) {
            const d = bloques[j] as Extract<BloqueMaqueta, { tipo: 'dato' }>
            datos.push({ etiqueta: d.etiqueta, valor: d.valor })
          }
          cuerpo.push(panelWord(datos))
          cuerpo.push(new Paragraph({ children: [], spacing: { before: 0, after: 0, line: 100 } }))
        }
        break
      case 'seccion':
        cuerpo.push(parrafo([{ texto: b.texto.toUpperCase(), negrita: true, color: HEX.acento, tamano: TIPOGRAFIA.seccion }], { espacio: ESPACIOS.seccion, unir: true, borde: 'seccion' }))
        break
      case 'sesion':
        cuerpo.push(parrafo([{ texto: `DÍA ${b.numero}`, negrita: true, color: HEX.acento, tamano: TIPOGRAFIA.sesionEtiqueta }], { espacio: { antes: ESPACIOS.sesion.antes, despues: 0 }, unir: true, borde: 'sesion' }))
        if (b.titulo) cuerpo.push(parrafo([{ texto: b.titulo, negrita: true, color: HEX.titulo, tamano: TIPOGRAFIA.sesionTitulo }], { espacio: { antes: 0, despues: b.fecha ? 0 : ESPACIOS.sesion.despues }, unir: true, borde: 'sesion' }))
        if (b.fecha) cuerpo.push(parrafo([{ texto: 'Fecha estimada: ', negrita: true, color: HEX.suave, tamano: TIPOGRAFIA.sesionDatos }, { texto: b.fecha, color: HEX.suave, tamano: TIPOGRAFIA.sesionDatos }], { espacio: { antes: 0, despues: ESPACIOS.sesion.despues }, unir: true, borde: 'sesion' }))
        break
      case 'momento':
        cuerpo.push(parrafo([
          { texto: '■  ', color: HEX.acento, tamano: TIPOGRAFIA.momento - 2 },
          { texto: b.nombre, negrita: true, color: HEX.titulo, tamano: TIPOGRAFIA.momento },
          ...(b.minutos !== null ? [{ texto: `  ·  ${b.minutos} min`, color: HEX.tenue, tamano: TIPOGRAFIA.momento }] : []),
        ], { espacio: ESPACIOS.momento, unir: true }))
        break
      case 'parrafo': {
        const runs: Run[] = b.etiqueta && b.valor
          ? [{ texto: `${b.etiqueta}: `, negrita: true, tamano: TIPOGRAFIA.cuerpo }, { texto: b.valor, tamano: TIPOGRAFIA.cuerpo }]
          : [{ texto: b.texto, tamano: TIPOGRAFIA.cuerpo }]
        cuerpo.push(parrafo(runs, { espacio: ESPACIOS.parrafo, sangria: b.enSesion ? SANGRIA_SESION : 0 }))
        break
      }
      case 'item':
        // El penúltimo elemento de una lista va con el último: nunca queda
        // uno solo al inicio de una página.
        cuerpo.push(parrafo([{ texto: b.texto, tamano: TIPOGRAFIA.cuerpo }], { espacio: ESPACIOS.item, sangria: b.enSesion ? SANGRIA_SESION : 0, vineta: true, sinPartir: true, unir: bloques[i + 1]?.tipo === 'item' && bloques[i + 2]?.tipo !== 'item' }))
        break
      case 'numerado':
        // Número literal del texto canónico (no se renumera), con sangría francesa.
        cuerpo.push(new Paragraph({
          children: [run({ texto: `${b.numero}.`, negrita: true, color: HEX.acento, tamano: TIPOGRAFIA.cuerpo }), new TextRun({ text: '\t', font: FUENTE }), run({ texto: b.texto, tamano: TIPOGRAFIA.cuerpo })],
          spacing: espacio(ESPACIOS.numerado),
          indent: { left: tw(16), hanging: tw(16) },
          tabStops: [{ type: TabStopType.LEFT, position: tw(16) }],
          keepNext: (enIndicadores && numeradoUnido(i)) || unirConFirma,
          keepLines: true,
          widowControl: true,
        }))
        break
      case 'evaluacion':
        cuerpo.push(parrafo([{ texto: 'Evaluación: ', negrita: true, color: HEX.acento, tamano: TIPOGRAFIA.evaluacion }, { texto: b.texto, tamano: TIPOGRAFIA.evaluacion }], { espacio: ESPACIOS.evaluacion, sangria: SANGRIA_SESION, sinPartir: true, borde: 'evaluacion' }))
        break
      case 'nota':
        cuerpo.push(parrafo([{ texto: b.texto, cursiva: true, color: HEX.suave, tamano: TIPOGRAFIA.nota }], { espacio: ESPACIOS.nota }))
        break
      case 'enlace':
        cuerpo.push(new Paragraph({
          spacing: espacio(ESPACIOS.item),
          keepLines: true,
          children: [
            new ExternalHyperlink({ link: b.url, children: [new TextRun({ text: b.etiqueta, font: FUENTE, size: tam(TIPOGRAFIA.cuerpo), color: '1D4ED8', underline: {} })] }),
            ...(b.detalle ? [run({ texto: ` — ${b.detalle}`, tamano: TIPOGRAFIA.cuerpo })] : []),
          ],
        }))
        break
    }
  }

  // Firma: solo datos reales; unida al último bloque de contenido.
  if (conFirma) {
    const firma = [
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: tw(esc(ESPACIOS.firma).antes), after: 0 }, keepNext: true, keepLines: true, children: [run({ texto: '______________________________', color: HEX.tenue, tamano: 10 })] }),
      ...(docente ? [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: tw(2), after: 0 }, keepNext: true, children: [run({ texto: docente, negrita: true, tamano: 10 })] })] : []),
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [run({ texto: 'Docente de grupo', color: HEX.suave, tamano: 10 })] }),
    ]
    cuerpo.push(...firma)
  }

  return documentoWord(enc, {
    etiquetaCompacta: 'Planeación didáctica',
    etiquetaPie: version ? `Planeación didáctica  ·  Versión ${version}` : 'Planeación didáctica',
    cuerpo,
  })
}
