// Consulta normativa: fidelidad estructural y semántica (sin IA ni red).
// Segmentación jerárquica (anexos, títulos, capítulos, transitorios, firma),
// exclusión de la periferia del portal, referencias reales por unidad,
// alcance de las divisiones, datos combinados de pasajes distintos y
// aplicabilidad personal no confirmada. Transversal: el caso sintético no
// depende de ninguna dependencia ni documento concreto.
//   npx tsx scripts/verificar-consulta-normativa-fidelidad.ts

export {}

import { readFileSync } from 'node:fs'
import { CONTRATO_FUNDAMENTACION, construirPaquete, diagnosticoNormativoActivo, FiltroNormativo, paqueteParaModelo, type DatosPublicacion, type Paquete } from '../lib/vigilancia/consultaNormativa'
import { construirPerfil, type PublicacionCentral } from '../lib/vigilancia/entrega'
import { extraerPaginas, segmentar, unirDocumentos } from '../lib/vigilancia/textoOficial'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}
const fixture = (n: string) => readFileSync(`scripts/fixtures/vigilancia/${n}`)

;(async () => {
  const pubs = JSON.parse(fixture('analisis-fovissste.json').toString('utf-8')) as PublicacionCentral[]
  const p17 = pubs.find((x) => x.identidad === 'dof:5806134')!
  const u17 = unirDocumentos([{ documento: null, unidades: segmentar((await extraerPaginas(fixture('dof-fovissste-17.html'), 'text/html', p17.url)).paginas) }])
  const porEncabezado = (e: string) => u17.find((u) => u.encabezado === e)

  // ============ Segmentación y periferia ============
  const anexo = porEncabezado('Anexo 1')
  const cuarto = porEncabezado('Transitorio CUARTO')
  const firma = porEncabezado('Firma')
  verificar(!!anexo && /MODELO DE EVALUACIÓN PARAMÉTRICA/.test(anexo.texto) && /Monto mínimo/.test(anexo.texto) && anexo.ruta === 'Anexo 1'
    && !!cuarto && !/ANEXO|Monto|tasa/i.test(cuarto.texto) && !!firma && !/Monto/.test(firma.texto) && !/Atentamente|R\.- 582962/.test(anexo.texto),
    'S1. El anexo es su propia unidad («Anexo 1»), separada del Transitorio CUARTO y de la firma')
  const todo = u17.map((u) => u.texto).join('\n')
  verificar(!/TIIE|Tipo de Cambio|19\.9222|CONSULTA POR FECHA|ENCUESTAS|usted está visualizando|Quejas y Sugerencias|AVISO LEGAL/.test(todo) && /\(R\.- 582962\)/.test(todo),
    'S2. La periferia del portal (aviso, menús, indicadores económicos, encuestas) queda fuera; el documento llega completo hasta su firma')
  const sintetico = segmentar([{ num: null, texto: [
    'DECRETO por el que se expide la Ley de Prueba.',
    'TÍTULO PRIMERO', 'Disposiciones generales',
    'CAPÍTULO I', 'Del objeto',
    'Artículo 1. Esta ley tiene por objeto:', 'I. Regular la primera materia;', 'II. Regular la segunda materia.',
    'CAPÍTULO II', 'De los apoyos para personas pensionadas',
    'Artículo 2. El apoyo será de $5,000 mensuales.', 'ANEXO ÚNICO del presente decreto contiene la tabla de montos.',
    'TRANSITORIOS', 'PRIMERO. El presente decreto entrará en vigor el 1 de enero de 2027.',
    'ANEXO ÚNICO', 'TABLA DE MONTOS', 'Artículo 1. Monto base de $1,000.',
    'Atentamente', 'La Secretaria.',
  ].join('\n') }])
  const s = (e: string) => sintetico.find((u) => u.encabezado === e)
  verificar(s('Artículo 1')?.ruta === 'Título Primero · Capítulo I' && /I\. Regular la primera[\s\S]*II\. Regular la segunda/.test(s('Artículo 1')!.texto)
    && s('Artículo 2')?.ruta === 'Título Primero · Capítulo II' && /ANEXO ÚNICO del presente decreto/.test(s('Artículo 2')!.texto)
    && !!s('Transitorio PRIMERO') && s('Transitorio PRIMERO')!.ruta === null
    && !!s('Anexo Único') && !!s('Anexo Único · Artículo 1') && !!s('Firma'),
    'S3. Jerarquía genérica: título › capítulo › artículo (fracciones dentro de su artículo); una mención en prosa del anexo no lo abre; el artículo del anexo se etiqueta «Anexo Único · Artículo 1»')

  // ============ Paquete: referencias y alcance ============
  const perfil = construirPerfil({ perfil: { estado: null, nivel: null, rol: 'Docente' }, instituciones: [], gruposActivos: [] })
  const datos = (pub: PublicacionCentral): DatosPublicacion => ({ objetivo: { novedadId: pub.novedad_id, documentoId: pub.documento_id, versionId: pub.version_id, entregaId: null }, publicacion: pub, unidades: u17, versionVigenteId: pub.version_id })
  const pq = construirPaquete(datos(p17), '¿Cómo se determinan la tasa de interés y el monto del crédito?', perfil)
  const fA = pq.fragmentos.find((f) => f.referencia === 'Anexo 1')!
  const aVig = pq.afirmaciones.find((x) => /1° de enero de 2027/.test(x.cita))!
  verificar(!!fA && fA.alcance?.frase === 'créditos en moneda nacional' && aVig.referencia === 'Transitorio PRIMERO' && aVig.alcance === null
    && !pq.fragmentos.some((f) => f.referencia === 'Transitorio CUARTO' && /Monto/.test(f.texto)),
    'R1. Referencias reales: el modelo paramétrico se cita como «Anexo 1» (alcance: créditos en moneda nacional), la entrada en vigor como «Transitorio PRIMERO»')
  const original = p17.analisis as unknown as { afirmaciones: Record<string, unknown>[] }
  const movido = { ...p17, analisis: { ...original, afirmaciones: original.afirmaciones.map((x) => ({ ...x, unidad: 'U99' })) } } as unknown as PublicacionCentral
  const pqMovido = construirPaquete(datos(movido), '¿Desde cuándo entra en vigor?', perfil)
  verificar(pqMovido.afirmaciones.find((x) => /1° de enero de 2027/.test(x.cita))?.referencia === 'Transitorio PRIMERO' && pqMovido.afirmaciones.every((x) => x.referencia !== 'U99'),
    'R2. Afirmaciones guardadas con identificadores de unidad antiguos se reubican por su cita literal: resegmentar no obliga a repetir el análisis')
  verificar(/SOLO para créditos en moneda nacional/.test(paqueteParaModelo(pq)) && /\(Anexo 1; SOLO para créditos en moneda nacional\)/.test(paqueteParaModelo(pq)),
    'R3. La evidencia que recibe el modelo declara el alcance de cada pasaje')

  // ============ Filtro: fidelidad y aplicabilidad ============
  const transmitir = (texto: string, paquete: Paquete = pq) => {
    const f = new FiltroNormativo(paquete)
    let salida = ''
    for (let i = 0; i < texto.length; i += 4) salida += f.agregar(texto.slice(i, i + 4))
    return { salida: salida + f.cerrar(), f }
  }
  const k = fA.clave
  const ajeno = transmitir(`La TIIE de fondeo es de 6.25% [${k}].`)
  verificar(ajeno.f.estadisticas.bloqueadas === 1 && ajeno.f.bloqueos[0].motivo === 'dato_sin_respaldo', 'D1. Una cifra del portal (TIIE 6.25%) ya no está en la evidencia: se bloquea')
  const sinAlcance = transmitir(`Las tasas de interés son de 8%, 8.25% u 8.50% [${k}].`)
  const conAlcance = transmitir(`Para los créditos en moneda nacional, la tasa es de 8%, 8.25% u 8.50% [${k}].`)
  const enSeccion = transmitir(`**Créditos en moneda nacional**\nLa tasa es de 8%, 8.25% u 8.50% [${k}].`)
  verificar(sinAlcance.f.bloqueos[0]?.motivo === 'alcance_omitido' && conAlcance.f.estadisticas.bloqueadas === 0 && /\(Anexo 1\)/.test(conAlcance.salida)
    && enSeccion.f.estadisticas.bloqueadas === 0 && /\*\*Créditos en moneda nacional\*\*\nLa tasa es/.test(enSeccion.salida),
    'A1. Alcance: las tasas sin decir que son de los créditos en moneda nacional se bloquean; con el alcance en la oración o en su encabezado se muestran con «(Anexo 1)»')
  const combinada = transmitir(`En los créditos en moneda nacional, con esos tres datos se calcula la tasa (8%, 8.25% u 8.50%) y el monto, que va de $203,274.54 a $1,854,434.44 [${k}].`)
  const separadas = transmitir(`En los créditos en moneda nacional, la tasa es de 8%, 8.25% u 8.50% según el puntaje [${k}]. En esos créditos en moneda nacional, el monto va de $203,274.54 a $1,854,434.44 [${k}].`)
  verificar(combinada.f.bloqueos[0]?.motivo === 'combinacion_de_pasajes' && separadas.f.estadisticas.bloqueadas === 0 && separadas.f.estadisticas.emitidas === 2,
    'A2. Tasa y monto: una oración que los atribuye al mismo cálculo (datos de pasajes distintos) se bloquea; dichos por separado se muestran')
  verificar(pq.aplicabilidad.resultado !== 'aplica', 'P0. Con el perfil de prueba la aplicabilidad no está confirmada')
  const presupone = transmitir(`**¿Cómo se determina tu crédito?**\nEn los créditos en moneda nacional, tu tasa será de 8%, 8.25% u 8.50% [${k}].`)
  const condicional = transmitir(`Si eres derechohabiente del FOVISSSTE y solicitas un crédito en moneda nacional, tu tasa sería de 8%, 8.25% u 8.50% [${k}].`)
  const parrafo = transmitir(`Si eres derechohabiente y pides un crédito en moneda nacional, el cálculo consideraría:\n- Tu puntuación en Buró de Crédito [${k}].\n\nPuedes acceder a un crédito en moneda nacional de hasta $1,854,434.44 [${k}].`)
  verificar(presupone.f.bloqueos.some((b) => b.motivo === 'aplicabilidad_presupuesta') && presupone.f.bloqueos.some((b) => b.motivo === 'encabezado_presupone') && !/tu crédito|tu tasa/.test(presupone.salida)
    && condicional.f.estadisticas.bloqueadas === 0 && parrafo.f.estadisticas.emitidas === 2 && parrafo.f.bloqueos.at(-1)?.motivo === 'aplicabilidad_presupuesta' && !/Puedes acceder/.test(parrafo.salida),
    'P1. Aplicabilidad no confirmada: «tu tasa será», «puedes acceder» y un encabezado «tu crédito» se bloquean; «Si eres derechohabiente…» (en la oración o al inicio del párrafo) se muestra')
  const confirmado: Paquete = { ...pq, aplicabilidad: { ...pq.aplicabilidad, resultado: 'aplica' } }
  verificar(transmitir(`En los créditos en moneda nacional, tu tasa será de 8%, 8.25% u 8.50% [${k}].`, confirmado).f.estadisticas.bloqueadas === 0,
    'P2. Si el perfil confirma la aplicabilidad, hablar en segunda persona no se bloquea')

  // ============ Metadatos, condiciones, fuentes y limitaciones ============
  // Oraciones reales bloqueadas en la prueba 1 repetida (Preview).
  const real1 = transmitir(`El **Acuerdo 17.1395.2026** es el acto administrativo mediante el cual la Junta Directiva aprobó formalmente su programa de créditos para el año 2027 [${aVig.clave}].`)
  verificar(real1.f.estadisticas.bloqueadas === 0 && /Acuerdo 17\.1395\.2026/.test(real1.salida) && pq.identificadores.includes('17.1395.2026') && pq.identificadores.includes('5806134'),
    'M1. Identificadores oficiales: «Acuerdo 17.1395.2026» no se valida como cifra (antes se bloqueaba por «17»)')
  const mT = pq.metadatosEvidencia.find((x) => x.tipo === 'titulo')!.clave
  const mP = pq.metadatosEvidencia.find((x) => x.tipo === 'publicacion')!.clave
  const mA = pq.metadatosEvidencia.find((x) => x.tipo === 'autoridad')!
  const ajenas = [transmitir(`Se otorgarán 17 créditos [${mT}].`), transmitir(`El programa entra en vigor el 1 de diciembre de 2026 [${mP}].`), transmitir(`Prevé 1395 acciones de vivienda [${mT}].`)]
  const propias = [transmitir('Se publicó en el Diario Oficial de la Federación el 1 de diciembre de 2026.'), transmitir(`Lo emitió el ISSSTE [${mA.clave}].`), transmitir(`Es el programa de financiamiento para 2027 [${mT}].`)]
  verificar(ajenas.every((x) => x.f.estadisticas.bloqueadas === 1) && propias.every((x) => x.f.estadisticas.bloqueadas === 0) && /\(ISSSTE\)/.test(mA.texto) && /\(datos de publicación\)|Diario Oficial/.test(propias[0].salida),
    'M2. Cada metadato respalda solo su significado: el identificador no da «17» ni «1395» créditos y la fecha de publicación no es entrada en vigor; publicación, autoridad (con siglas) y año del título sí')
  const real2 = transmitir(`Si eres derechohabiente del ISSSTE y aún no has ejercido tu crédito, este programa sería el marco bajo el cual podrías solicitarlo el próximo año.`)
  const respaldada = transmitir(`Si eres derechohabiente del FOVISSSTE, podrías solicitar uno de estos créditos [${pq.afirmaciones.find((x) => /48,000/.test(x.cita))!.clave}].`)
  const conversacional = transmitir('Si tienes dudas sobre tu caso, consulta directamente al FOVISSSTE.')
  const p16 = pubs.find((x) => x.identidad === 'dof:5804320')!
  const u16 = unirDocumentos([{ documento: null, unidades: segmentar((await extraerPaginas(fixture('dof-fovissste-16.html'), 'text/html', p16.url)).paginas) }])
  const pq16 = construirPaquete({ objetivo: { novedadId: p16.novedad_id, documentoId: p16.documento_id, versionId: p16.version_id, entregaId: null }, publicacion: p16, unidades: u16, versionVigenteId: p16.version_id }, '¿A quién va dirigido?', perfil)
  const exclusionReal = transmitir('Si eres derechohabiente del FOVISSSTE y no cuentas con vivienda propia, podrías considerar este programa.', pq16)
  verificar(real2.f.bloqueos[0]?.motivo === 'condicion_sin_respaldo' && respaldada.f.estadisticas.bloqueadas === 0 && conversacional.f.estadisticas.bloqueadas === 0 && exclusionReal.f.estadisticas.bloqueadas === 0,
    'E1. Condiciones: «aún no has ejercido tu crédito» (no está en el texto) se bloquea aunque sea condicional; «no cuentas con vivienda propia» se admite donde el texto lo establece; una condición conversacional no se valida')
  const real3 = transmitir(`El programa prevé hasta 48,000 créditos hipotecarios [${pq.afirmaciones.find((x) => /48,000/.test(x.cita))!.clave}].\nFuente:\nDOF – Acuerdo 17.1395.2026, Programa Anual de Esquemas de Financiamiento 2027 del FOVISSSTE (1 de diciembre de 2026)`)
  verificar(real3.f.estadisticas.bloqueadas === 0 && real3.f.bloqueos.filter((b) => b.motivo === 'fuente_redundante').length === 2 && !/DOF –|Fuente:\n/.test(real3.salida) && (real3.salida.match(/Fuente oficial:/g) ?? []).length === 1,
    'F1. Líneas de fuente redundantes: se omiten en silencio, no cuentan como bloqueo y queda una sola fuente oficial')
  const real4 = transmitir(`Para determinar las condiciones de cada crédito en moneda nacional, se usa un modelo que toma en cuenta el salario, la puntuación en Buró de Crédito y la antigüedad laboral, y con esas variables se asigna una tasa de interés individual (8%, 8.25% u 8.50%) y un monto que va de $203,274.54 a $1,854,434.44 [${k}].`)
  const nota = real4.salida.split('\n\nFuente oficial:')[0]
  const citas = [...nota.matchAll(/«([^»]+)»/g)].map((m) => m[1])
  verificar(real4.f.bloqueos[0]?.motivo === 'combinacion_de_pasajes' && /^El documento lo establece así \(Anexo 1, solo para créditos en moneda nacional\): «/.test(nota)
    && citas.length === 3 && citas.every((c) => anexo!.texto.includes(c)) && citas.some((c) => /8\.25%/.test(c)) && citas.some((c) => /Monto mínimo: \$203,274\.54/.test(c))
    && !/Omití|si quieres|te lo explico|pregunta/i.test(real4.salida),
    'L1. Limitación natural: la oración que mezclaba tasa y monto se bloquea, y en su lugar se muestran los pasajes LITERALES que respaldan sus datos, con referencia y alcance; sin contador ni invitación')
  const nada = transmitir('Tiene 999 beneficios [A1].')
  verificar(/^No pude responder con exactitud a partir del texto oficial consultado\./.test(nada.salida) && !/«/.test(nada.salida),
    'L2. Si nada se puede mostrar y no hay pasajes que respalden lo pedido, se dice con naturalidad; nunca se citan datos sin respaldo')
  const despues = transmitir(`El programa prevé hasta 48,000 créditos hipotecarios y 13,000 acciones de vivienda. [${pq.afirmaciones.find((x) => /48,000/.test(x.cita))!.clave}] Entra en vigor el 1 de enero de 2027. [${aVig.clave}]`)
  verificar(/vivienda \(cuerpo del acuerdo\)\. Entra en vigor el 1 de enero de 2027 \(Transitorio PRIMERO\)\./.test(despues.salida)
    && pq16.afirmaciones.some((x) => x.referencia === 'Capítulo Primero · Segundo') && fA.referencia === 'Anexo 1',
    'R4. Referencias antes del punto final y con la estructura real: «cuerpo del acuerdo», «Transitorio PRIMERO», «Anexo 1», «Capítulo Primero · Segundo»')

  // ============ Instrumentación y contrato ============
  verificar(combinada.f.bloqueos[0].oracion.length <= 300 && combinada.f.bloqueos[0].detalle.includes('203,274.54')
    && diagnosticoNormativoActivo({ VERCEL_ENV: 'preview' }) && !diagnosticoNormativoActivo({ VERCEL_ENV: 'preview', CONSULTA_NORMATIVA_DIAGNOSTICO: '0' })
    && !diagnosticoNormativoActivo({ VERCEL_ENV: 'production', CONSULTA_NORMATIVA_DIAGNOSTICO: '1' }) && !diagnosticoNormativoActivo({}),
    'I1. Cada bloqueo guarda motivo, detalle y oración (acotada); el diagnóstico solo se registra en Preview, desactivable, y nunca en Production ni local')
  verificar(['SOLO para', 'Una oración = un pasaje', 'Un resultado se explica solo con las variables y el cálculo', '«Si eres…, podrías…»', 'No presupongas derechos', 'No agregues requisitos, condiciones ni exclusiones'].every((x) => CONTRATO_FUNDAMENTACION.includes(x)),
    'C1. El contrato exige alcance, un pasaje por oración, relación dato-cálculo y aplicabilidad condicional')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
