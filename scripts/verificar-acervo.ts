// scripts/verificar-acervo.ts
//
// Acervo educativo (F1), pruebas puras (sin red ni base): catálogo,
// identidad, fragmentación, planificación incremental, lote SQL idempotente,
// términos de consulta y descarga segura (intermedios TLS, rangos IP).
// Las pruebas contra E2E (recuperación, aislamiento, rendimiento,
// idempotencia real) se ejecutan con el procedimiento de base de datos.
// Uso: npx tsx scripts/verificar-acervo.ts

import { readFileSync } from 'node:fs'
import { CATALOGO_ACERVO, LIMITACIONES_ACERVO, faseDeGrado } from '../lib/acervo/catalogo'
import { esPaginaDeIndice, fragmentosDePaginas, VERSION_FRAGMENTACION } from '../lib/acervo/fragmentar'
import { edicionYCiclo, planificar, sqlDelLote, type ResultadoEntrada } from '../lib/acervo/ingestar'
import { terminosDeConsulta, formas, coinciden, esVerboConversacional } from '../lib/acervo/recuperar'
import { CATALOGO_REFERENCIAS } from '../lib/vigilancia/referencias/catalogo'
import { identificar } from '../lib/vigilancia/referencias/verificar'
import { esIpNoPublica } from '../lib/vigilancia/descargaSegura'
import { AUTORIDADES_TLS } from '../lib/vigilancia/intermediosTls'
import tls from 'node:tls'
import { X509Certificate } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FuentesVerificadas, filasDeEnlaces } from '../components/Asistente/FuentesVerificadas'
import { afirmacionesDe, analizarRiesgo, lineaPrecision, metricasPrecision, senalesDe, senalesDeRevision } from '../lib/acervo/riesgo'
import { descargarSeguro, lookupSeguro, type RespuestaCruda } from '../lib/vigilancia/descargaSegura'
import { INSTRUCCION_PRECISION_EDUCATIVA, bloqueEvidenciaAcervo, prepararEvidenciaAcervo, terminosDistintivos, contextoDelGrupo, contextoExplicito, contextoDeDestino, esPropio, gradoExplicito, grupoExplicito, priorizarPorNivel, cicloEscolarVigente, faseExplicita, terminosPresentes, type EvidenciaAcervo, type PiezaEvidencia } from '../lib/acervo/evidencia'
import { FiltroCitasAcervo, fuentesDeCitas, quitarCitasAcervo, validarCitas, datosVerificables } from '../lib/acervo/citas'
import { claseDeFuente as claseDeFuente17, fuentesConEnlace, leerFuenteConfirmada } from '../lib/asistente/fuentesConfirmadas'
import { anclasDeCitas, anclasPorFuente, anclasVigentes, combinarFuentes, datosLocalizados, evaluarEvidencias, evidenciasDeInspeccion, evidenciasWeb, heredarFuentes, limitarFuentes, renglonesDe, renglonesEstructurales, resumenDeEvidencias, normalizarRenglon, MAXIMO_FUENTES } from '../lib/acervo/anclas'
import { leerFuenteOficialExterna } from '../lib/asistente/fuentesConfirmadas'
import { planificarEdicion, ensamblarEdicion } from '../lib/chat/edicionParcial'

let fallos = 0
function verificar(ok: boolean, nombre: string) { console.log(`${ok ? '✓' : '✗'} ${nombre}`); if (!ok) fallos++ }

// 1. Catálogo
const ids = CATALOGO_ACERVO.map((e) => e.identidad)
verificar(new Set(ids).size === ids.length, '1a. Identidades únicas')
verificar(CATALOGO_ACERVO.filter((e) => e.autoridad === 'curricular').every((e) => e.autoridad === 'curricular' && e.identidad.startsWith('ref:sep:') && CATALOGO_REFERENCIAS.some((r) => r.identidad === e.referencia)),
  '1b. Autoridad curricular: solo documentos SEP ya verificados como referencia')
verificar(CATALOGO_ACERVO.every((e) => e.autoridad === 'curricular' || (e.url.startsWith('https://') && e.hosts.includes(new URL(e.url).hostname) && e.marcas.length >= 3 && e.condicion.length > 20)),
  '1c. Fuentes factuales: URL https de un host permitido, ≥3 marcas de identidad y condición de uso registrada')
verificar(['preescolar', 'primaria', 'secundaria'].every((n) => CATALOGO_ACERVO.some((e) => e.niveles.includes(n as never))) && [2, 3, 4, 5, 6].every((f) => CATALOGO_ACERVO.some((e) => e.autoridad === 'curricular' && e.fases.includes(f))),
  '1d. Cobertura estructural: preescolar, primaria y secundaria; autoridad curricular en las fases 2 a 6')
verificar(faseDeGrado('primaria', 1) === 3 && faseDeGrado('primaria', 4) === 4 && faseDeGrado('primaria', 6) === 5 && faseDeGrado('secundaria', 2) === 6 && faseDeGrado('preescolar', 3) === 2, '1e. Grado → fase (Plan 2022)')
verificar(LIMITACIONES_ACERVO.some((l) => /CONALITEG/.test(l.fuente)) && LIMITACIONES_ACERVO.some((l) => /UNAM/.test(l.fuente)), '1f. Limitaciones registradas (CONALITEG cifrado, UNAM NC-ND, …)')

// 2. Identidad (reutiliza identificar)
const ns5 = CATALOGO_ACERVO.find((e) => e.identidad === 'edu:sep:nuestros-saberes-5')!
const textoBueno = `Página 1 Nuestros saberes: Libro para alumnos, maestros y familia. Quinto grado. Fue elaborado y editado por la Dirección General de Materiales Educativos de la Secretaría de Educación Pública. ${'Contenido educativo. '.repeat(40)}`
const marcas = ns5.autoridad === 'factual' ? ns5.marcas : []
verificar(identificar(textoBueno, { marcas, titulo: { tipo: 'fijo', valor: 'x' }, fechaPublicacion: null, url: 'https://x' }).ok, '2a. Identidad verificada contra el contenido')
const otroGrado = textoBueno.replace('Quinto grado', 'Cuarto grado')
verificar(!identificar(otroGrado, { marcas, titulo: { tipo: 'fijo', valor: 'x' }, fechaPublicacion: null, url: 'https://x' }).ok, '2b. Otro grado (marca ausente) → rechazado')
verificar(JSON.stringify(edicionYCiclo('Primera edición, 2024 Primera reimpresión, 2024 (ciclo escolar 2025-2026) D.R.')) === JSON.stringify({ edicion: 'Primera edición, 2024 Primera reimpresión, 2024 (ciclo escolar 2025-2026)', ciclo: '2025-2026' }) && edicionYCiclo('sin datos').ciclo === null,
  '2c. Edición y ciclo extraídos del propio documento (null si no los declara)')

// 3. Fragmentación
verificar(esPaginaDeIndice('Materia………111\nVolumen………111\nFluidez………112\nÁtomo………112\nPresión………112') && esPaginaDeIndice('Oxígeno 109 Argón 109 Dióxido de carbono 109 Vapor de agua 109 Volumen 110 Fluidez 110 Compresibilidad 110 Miscible 110 Energía 110') && !esPaginaDeIndice('El 24 de febrero del año 1821, Agustín de Iturbide promulgó el Plan de Iguala para declarar la Independencia. Tras algunos meses logró consumarla.'),
  '3a. Índices (con y sin puntos guía) se omiten; el texto corrido no')
const largo = 'El ciclo del agua es un proceso continuo. '.repeat(80)
const fr = fragmentosDePaginas([{ num: 7, texto: largo }, { num: 8, texto: 'corto' }], 'https://conocetuslibros.sep.gob.mx/x.pdf', 'Libro')
verificar(fr.length >= 2 && fr.every((f) => f.pagina === 7 && f.url.endsWith('#page=7') && f.texto.length <= 1300 && f.texto.length >= 80) && fr.map((f) => f.orden).join() === fr.map((_, i) => i).join(),
  '3b. Fragmentos ≤1 200 caracteres con página, enlace #page=N y orden; páginas sin texto se omiten')

// 4. Planificación incremental e idempotencia del lote
const ahora = Date.parse('2026-12-21T12:00:00Z')
const estado = [{ identidad: ids[0], huella: 'a'.repeat(64), estado: 'indexado' as const, verificado_en: '2026-12-20T00:00:00Z' }, { identidad: ids[1], huella: 'b'.repeat(64), estado: 'indexado' as const, verificado_en: '2026-10-01T00:00:00Z' }, { identidad: ids[2], huella: null, estado: 'rechazado' as const, verificado_en: '2026-12-20T00:00:00Z' }]
const plan = planificar(CATALOGO_ACERVO, estado, { ahora, vigenciaDias: 30 }).map((e) => e.identidad)
verificar(!plan.includes(ids[0]) && plan.includes(ids[1]) && plan.includes(ids[2]) && plan.length === ids.length - 1, '4a. Solo lo nuevo, lo rechazado o lo vencido se descarga')
const fila = { identidad: ids[0], autoridad: 'curricular' as const, institucion: 'SEP', titulo: "Plan d'estudio", url: 'https://x.sep.gob.mx/p.pdf', niveles: ['primaria'], grados: [], fases: [3], areas: [], edicion: null, ciclo: null, referencia: 'ref:sep:plan-de-estudio-2022', huella: 'a'.repeat(64), bytes: 10, paginas: 1 }
const igual: ResultadoEntrada = { tipo: 'indexado', fila, fragmentos: [{ orden: 0, pagina: null, encabezado: 'x', texto: "O'Higgins y la independencia de Chile.", url: 'https://x.sep.gob.mx/p.pdf' }] }
const l1 = sqlDelLote([igual], estado)
verificar(l1.resumen[0].accion === 'sin_cambios' && !/delete|insert into public\.fragmentos/.test(l1.sql), '4b. Misma huella: no se reescribe ningún fragmento')
const l2 = sqlDelLote([{ ...igual, fila: { ...fila, huella: 'c'.repeat(64) } }], estado)
verificar(l2.resumen[0].accion === 'actualizado' && l2.sql.includes("O''Higgins") && l2.sql.includes("Plan d''estudio") && /delete from public\.fragmentos_acervo/.test(l2.sql) && /^begin;[\s\S]*commit;$/.test(l2.sql),
  '4c. Huella nueva: reemplazo transaccional, texto escapado')
const l3 = sqlDelLote([{ tipo: 'rechazado', entrada: CATALOGO_ACERVO[0], motivo: 'http: estado 503' }], estado)
verificar(l3.resumen[0].accion === 'rechazo_transitorio_conserva_indexado' && !/insert|delete/.test(l3.sql), '4d. Un rechazo transitorio nunca borra un documento ya indexado')
verificar(String(VERSION_FRAGMENTACION).length > 0 && readFileSync('lib/acervo/ingestar.ts', 'utf8').includes('fragmentacion:${VERSION_FRAGMENTACION}'), '4e. La huella incluye la versión de la fragmentación')

// 5. Términos de consulta
verificar(JSON.stringify(terminosDeConsulta('¿Cuándo se firmó el Plan de Iguala?')) === JSON.stringify(['firmo', 'plan', 'iguala']) && terminosDeConsulta('Explícame la Revolución de 1910').includes('1910') && terminosDeConsulta('de la y el').length === 0,
  '5a. Términos en orden, sin palabras vacías; años conservados')

// 6. Descarga segura
const sujetos = AUTORIDADES_TLS.slice(tls.rootCertificates.length).map((p) => new X509Certificate(p))
verificar(sujetos.length === 2 && sujetos.every((c) => !c.ca || tls.rootCertificates.some((r) => new X509Certificate(r).subject === c.issuer)) && sujetos.every((c) => Date.parse(c.validTo) > ahora),
  '6a. Intermedios TLS vigentes cuyo emisor es una raíz confiable de Node (no amplían la confianza)')
verificar(!esIpNoPublica('192.0.66.161') && esIpNoPublica('192.0.0.8') && esIpNoPublica('192.0.2.10') && esIpNoPublica('192.168.1.1') && esIpNoPublica('10.0.0.1'),
  '6b. Rangos reservados exactos: 192.0.0.0/24 y 192.0.2.0/24 bloqueados; 192.0.66.161 (público) permitido')

// 7. Migración: solo servidor y sin vínculo con la vigilancia
const m = readFileSync('supabase/migrations/20261224000000_acervo_educativo.sql', 'utf8')
verificar(/enable row level security/.test(m) && /revoke all on public\.acervo_documentos, public\.fragmentos_acervo from anon, authenticated/.test(m) && /grant execute on function public\.buscar_acervo\([^)]*\) to service_role/.test(m) && !/novedades_oficiales|insert into public\.documentos_oficiales/.test(m),
  '7a. Tablas solo del servidor; sin novedades ni escritura en la memoria normativa')

// ============================================================
// 8. F2: fase, términos, citas, validación y fuentes (puro)
// ============================================================
verificar(faseExplicita('Examen para quinto de primaria') === 5 && faseExplicita('para 2° de primaria') === 3 && faseExplicita('3er grado de secundaria') === 6 && faseExplicita('niños de preescolar') === 2 && faseExplicita('Explícame la fotosíntesis') === null,
  '8a. Fase explícita del mensaje (prioridad sobre la del grupo)')
verificar(cicloEscolarVigente(new Date('2026-12-21')) === '2026-2027' && cicloEscolarVigente(new Date('2027-03-01')) === '2026-2027' && cicloEscolarVigente(new Date('2027-08-20')) === '2027-2028', '8b. Ciclo escolar vigente (agosto a julio)')
verificar(JSON.stringify(terminosDeConsulta('Hazme un mapa conceptual del ciclo del agua para tercero')) === JSON.stringify(['ciclo', 'agua']) && JSON.stringify(terminosDeConsulta('Hazme un examen de 5 preguntas sobre la Independencia de México')) === JSON.stringify(['independencia', 'mexico']),
  '8c. Las palabras de la tarea (mapa, examen, preguntas…) no recuperan evidencia; las del tema sí')
const pieza = (clave: string, texto: string, extra: Partial<PiezaEvidencia['fragmento']> = {}): PiezaEvidencia => ({ clave, extracto: texto, fragmento: { fragmento_id: 1, identidad: 'edu:sep:nuestros-saberes-5', titulo: 'Nuestros saberes: Libro para alumnos, maestros y familia. Quinto grado', institucion: 'Secretaría de Educación Pública (Dirección General de Materiales Educativos)', autoridad: 'factual', ciclo: '2023-2024', pagina: 220, encabezado: 'Nuestros saberes 5°, p. 220', texto, url: 'https://conocetuslibros.sep.gob.mx/x.pdf#page=220', niveles: ['primaria'], grados: [5], fases: [5], puntaje: 5, ...extra } })
const IGUALA = 'El México independiente El 24 de febrero del año 1821, Agustín de Iturbide promulgó el Plan de Iguala para declarar la Independencia.'
const piezas = [pieza('E1', IGUALA), pieza('E2', 'Los aerosoles son diminutas partículas sólidas o gotas de líquido suspendidas en el aire.', { identidad: 'edu:nasa:calendario-ciencia-2027', ciclo: null, pagina: 7, url: 'https://assets.science.nasa.gov/x.pdf#page=7', institucion: 'NASA (Administración Nacional de Aeronáutica y el Espacio)', titulo: 'Ciencia de la NASA 2027' })]
const respuesta = 'El Plan de Iguala se proclamó el 24 de febrero de 1821 [E1]. El humo contiene partículas sólidas suspendidas en el aire, llamadas aerosoles. [E2] Es un buen tema para tu clase.'
const salidas = [1, 2, 3, 5, 7, 11, 1000].map((paso) => { const f = new FiltroCitasAcervo(); let t = ''; for (let i = 0; i < respuesta.length; i += paso) t += f.agregar(respuesta.slice(i, i + paso)); t += f.cerrar(); return { t, c: f.citas } })
const esperado = 'El Plan de Iguala se proclamó el 24 de febrero de 1821. El humo contiene partículas sólidas suspendidas en el aire, llamadas aerosoles. Es un buen tema para tu clase.'
verificar(salidas.every((x) => x.t === esperado && x.c.length === 2 && x.c[0].clave === 'E1' && /Plan de Iguala/.test(x.c[0].oracion) && x.c[1].clave === 'E2' && /aerosoles/.test(x.c[1].oracion)),
  '8d. Claves retiradas del texto en cualquier corte; cada una con su oración (también si va después del punto)')
verificar(quitarCitasAcervo('Texto sin claves [nota] y [E] suelto.').texto === 'Texto sin claves [nota] y [E] suelto.' && quitarCitasAcervo('Dos fuentes [E1, E2].').citas.length === 2, '8e. Texto sin claves intacto; varias claves en un corchete')
const v1 = validarCitas([{ clave: 'E1', oracion: 'El Plan de Iguala se proclamó el 24 de febrero de 1821.' }], piezas)
const v2 = validarCitas([{ clave: 'E1', oracion: 'El Plan de Iguala se firmó en 1820.' }], piezas)
const v3 = validarCitas([{ clave: 'E1', oracion: 'La fotosíntesis ocurre en las hojas de las plantas.' }, { clave: 'E9', oracion: 'x y z' }], piezas)
const otroHecho = [pieza('E1', 'En 1820 se restableció la Constitución de Cádiz en la Nueva España. En 1821, Agustín de Iturbide proclamó el Plan de Iguala.')]
const v4 = validarCitas([{ clave: 'E1', oracion: 'El Plan de Iguala se proclamó en 1820.' }], otroHecho)
const v5 = validarCitas([{ clave: 'E1', oracion: 'Iturbide proclamó el Plan de Iguala en 1821.' }], otroHecho)
verificar(!v4.validas.size && /misma oración/.test(v4.descartadas[0].motivo) && v5.validas.has('E1'), '8f2. Un dato de otro hecho del mismo fragmento no respalda la afirmación (coocurrencia por oración)')
verificar(v1.validas.has('E1') && !v2.validas.has('E1') && /1820/.test(v2.descartadas[0].motivo) && !v3.validas.size && v3.descartadas.some((d) => /sin relación/.test(d.motivo)) && v3.descartadas.some((d) => /inexistente/.test(d.motivo)),
  '8f. Cita válida (fecha y año en el fragmento); 1820 citado → descartado; oración ajena o clave inventada → descartadas')
verificar(JSON.stringify(datosVerificables('El 24 de febrero de 1821 y el 5% de 3 grupos')) === JSON.stringify(['24 de febrero', '1821']) , '8g. Datos verificables: fechas y cifras (no dígitos sueltos)')
const fuentes = fuentesDeCitas(validarCitas([{ clave: 'E1', oracion: IGUALA }, { clave: 'E2', oracion: 'Los aerosoles son partículas sólidas suspendidas en el aire.' }], piezas).validas, '2026-2027', '2026-12-21T12:00:00.000Z')
verificar(fuentes.length === 2 && fuentes[0].url.endsWith('#page=220') && fuentes[0].edicionAnterior && /p\. 220 · edición del ciclo 2023-2024 \(anterior al ciclo vigente 2026-2027\)/.test(fuentes[0].nota ?? '') && fuentes[1].nota === 'p. 7',
  '8h. Fuentes con enlace a la página y edición anterior rotulada como tal')
const releida = fuentes.map((f) => leerFuenteConfirmada(JSON.parse(JSON.stringify(f))))
const enlaces = fuentesConEnlace(releida.filter(Boolean) as never)
verificar(releida.every(Boolean) && enlaces.length === 2 && enlaces.every((e) => e.clase === 'consultada' && !!e.nota) && leerFuenteConfirmada({ ...fuentes[0], url: 'http://x' }) === null && leerFuenteConfirmada({ ...fuentes[0], identidad: 'x' }) === null,
  '8i. Persistencia: la fuente se relee validada (enlace https, identidad) y se presenta con su nota')
const ev: EvidenciaAcervo = { piezas, terminos: ['plan', 'iguala'], fase: 5, contexto: { nivel: 'primaria', grado: 5, fase: 5 }, cicloVigente: '2026-2027', ms: 1, recuperados: 2 }
const bloque = bloqueEvidenciaAcervo(ev)
verificar(bloque.includes('[E1] Secretaría de Educación Pública') && bloque.includes('anterior al ciclo vigente') && /no basta con que comparta palabras/.test(bloque) && /nunca justifica un error/.test(bloque) && /fuente factual nunca los sustituye/.test(bloque) && !/https?:\/\//.test(bloque),
  '8j. Paquete: claves, edición y ciclo, reglas de respaldo, ejemplos correctos y autoridad curricular; sin URLs para el modelo')
verificar(terminosPresentes('Caras planas iguales en un prisma', ['plan', 'iguala']).length === 0 && terminosPresentes(IGUALA, ['plan', 'iguala']).length === 2, '8k. Pertinencia por palabras exactas: «planas iguales» no es «Plan de Iguala»')
const ruta = readFileSync('app/api/chat/route.ts', 'utf8')
verificar(/userId && !normativaDelTurno && !tieneImagenAdjunta && !esEdicionDocumento\s*\n\s*&& generaContenidoEducativo\(/.test(ruta) && /if \(acervoActivo\(\) && contextoEducativoDelTurno && !soloEstructural\)/.test(ruta) && /const soloEstructural = !!parcialDelTurno && parcialDelTurno\.generar\.every\(\(g\) => g\.motivo === 'dependencia'\)/.test(ruta) && /filtroCitas = evidenciaAcervo\?\.piezas\.length \? new FiltroCitasAcervo\(\) : null/.test(ruta) && /quitarCitasAcervo\(textoModelo\)/.test(ruta) && /bloque\.replace\(\/\\s\*\\\[\[EC\]/.test(ruta),
  '8l. Ruta: evidencia en toda generación educativa, también ediciones con contenido (no normativa, imágenes, entregas sin cambios ni ediciones parciales solo estructurales); claves filtradas en stream, documentos y visuales')

// ============================================================
// 13. Recuperación temática: lo operativo se retira en su contexto; el límite, después
// ============================================================
{
  const t = (m: string, n?: number) => terminosDeConsulta(m, n).join(',')
  const REAL = 'Elabora un examen de Historia para cuarto grado de primaria, con 10 reactivos de opción múltiple sobre la Independencia de México. Incluye preguntas sobre el Plan de Iguala, sus tres garantías y la consumación de la Independencia. Agrega la clave de respuestas y utiliza fuentes históricas verificadas'
  verificar(t(REAL) === 'historia,independencia,mexico,plan,iguala,tres,garantias,consumacion',
    '13a. Mensaje real (iPhone 15:03): las instrucciones operativas (elabora, 10 reactivos, opción múltiple, incluye, clave de respuestas, fuentes verificadas) se retiran y el tema completo cabe en el límite')
  verificar(t('Elabora un examen de 10 reactivos de opción múltiple sobre fracciones equivalentes para cuarto grado') === 'fracciones,equivalentes'
      && t('Genera una actividad sobre el ciclo del agua y la evaporación, con su clave de respuestas') === 'ciclo,agua,evaporacion'
      && t('Prepara 5 preguntas de verdadero o falso sobre las fuentes de energía renovables') === 'fuentes,energia,renovables'
      && t('Hazme un cuestionario de 8 preguntas sobre la Revolución Mexicana y Francisco I. Madero para quinto grado') === 'revolucion,mexicana,francisco,madero'
      && t('Hazme un mapa conceptual de los tipos de texto narrativo') === 'tipos,texto,narrativo',
    '13b. Distintos dominios: cantidad + unidad, formato de reactivo, clave, tipo de material y procedencia pedida no son tema')
  verificar(t('¿Cómo diseño buenos reactivos de opción múltiple para evaluar comprensión lectora?').includes('opcion,multiple') && t('¿Qué es la evaluación formativa y cómo se diferencia de la sumativa?').startsWith('evaluacion,formativa')
      && t('Dame ejemplos de preguntas de respuesta abierta para evaluar el pensamiento crítico').startsWith('respuesta,abierta') && t('¿Qué dice el Plan de Estudio 2022 sobre la evaluación?').includes('plan,estudio,2022,evaluacion')
      && t('¿Qué es el tiempo atmosférico y cómo se diferencia del clima?').startsWith('tiempo,atmosferico') && t('Elabora un examen sobre el mapa de México y sus estados') === 'mapa,mexico,estados'
      && t('¿Qué son las fuentes históricas?') === 'fuentes,historicas' && t('Explica las opciones de transporte de la ciudad').startsWith('opciones,transporte'),
    '13c. Palabras legítimas del tema se conservan: opción múltiple en una consulta, evaluación, respuesta abierta, Plan de Estudio, tiempo atmosférico, mapa, fuentes históricas, opciones')
  const largo = 'Elabora un examen sobre volcanes, sismos, placas tectónicas, erupciones, magma, lava, cenizas y la erupción del Paricutín en Michoacán'
  verificar(t(largo).split(',').length === 8 && t(largo).includes('paricutin') && t(largo).includes('michoacan') && t(largo, 30).split(',').indexOf('paricutin') > t(largo, 30).split(',').indexOf('volcanes'),
    '13d. El límite se aplica después de priorizar: con más de ocho términos del tema, los nombres propios se conservan y el orden original (las frases) se mantiene')
  verificar(t('Elabora una guía sobre cómo usar la opción múltiple').includes('opcion,multiple') && t('Diseña una actividad sobre la elaboración de mapas conceptuales') === 'elaboracion,mapas,conceptuales'
      && t('Prepara un cuestionario sobre la evaluación formativa') === 'evaluacion,formativa' && t('Elabora un examen con el tema: verdadero o falso en la lógica') === 'verdadero,falso,logica'
      && t('Elabora un examen sobre volcanes y utiliza fuentes verificadas') === 'volcanes' && t('Genera una actividad sobre el ciclo del agua y la evaporación, con su clave de respuestas') === 'ciclo,agua,evaporacion',
    '13e. Una expresión operativa DENTRO del tema explícito («sobre», «acerca de», «tema») se conserva; la cláusula temática termina en la siguiente instrucción («, con su clave…», «y utiliza fuentes…»)')
}

// ============================================================
// 14. Contrato de evidencia único: citas web y acervo (examen real de la ronda del 24-dic, 22:40 UTC)
// ============================================================
{
  const T1 = readFileSync('scripts/fixtures/ediciones/r25-t1-independencia.txt', 'utf8')
  const T2 = T1.replace('b) Se convirtió en colonia de Francia', 'b) Se convirtió en colonia de Portugal')
  const ren = (ini: string) => T1.split('\n').find((l) => l.startsWith(ini))!
  const h = (ini: string) => renglonesDe(T1).find((r) => r.visible === normalizarRenglon(ren(ini)))!.huella!
  const GOB = 'https://www.gob.mx/defensa/documentos/24-de-febrero-de-1821-proclamacion-del-plan-de-iguala-233730'
  const NEM1 = 'https://nuevaescuelamexicana.sep.gob.mx/contenido/coleccion/la-consumacion-de-la-independencia/'
  const NEM3 = 'https://nuevaescuelamexicana.sep.gob.mx/contenido/coleccion/la-consumacion-de-la-independencia-3/'
  // Asociaciones de cita (sanitizadas): el bloque de la respuesta, su URL y el cited_text.
  const E3 = ren('El 24 de febrero de 1821, Iturbide')
  const E1 = ren('La alianza entre ambos dirigentes')
  const E10 = ren('Con la llegada del Ejército Trigarante a la Ciudad de México el 27')
  const bloques = [
    { texto: E3, citas: [{ url: GOB, citado: 'El 24 de febrero de 1821, Agustín de Iturbide reunió a sus tropas en Iguala y les leyó un manifiesto dirigido a la población de la Nueva España en el que declaraba la independencia.' }] },
    // Un bloque con dos renglones: una clave cuyo dato (27 de septiembre de 1821) no está en el texto citado y una explicación que sí.
    { texto: `Reactivo 9 — Respuesta correcta: c) 27 de septiembre de 1821\n${E1}`, citas: [{ url: NEM1, citado: 'La alianza entre los dirigentes Vicente Guerrero y Agustín de Iturbide quedó sellada con el abrazo de Acatempan y la firma del Plan de Iguala.' }] },
    { texto: E10, citas: [{ url: NEM3, citado: 'Con la llegada del Ejército Trigarante a la Ciudad de México el 27 de septiembre de 1821 concluyó el movimiento de Independencia y nació México.' }] },
    // Evidencia insuficiente: el texto citado no respalda la afirmación.
    { texto: ren('El Ejército de las Tres Garantías'), citas: [{ url: GOB, citado: 'La Secretaría de la Defensa Nacional conmemora cada año esta fecha con una ceremonia oficial.' }] },
    // URL no seleccionada como fuente verificada: no produce evidencia.
    { texto: ren('En los Tratados de Córdoba'), citas: [{ url: 'https://www.ejemplo.com/independencia', citado: 'En los Tratados de Córdoba se ratificó el Plan de Iguala.' }] },
  ]
  const { evaluadas, anclasPorClave } = evaluarEvidencias(evidenciasWeb(bloques, new Set([GOB, NEM1, NEM3])), T1)
  const porFuente = anclasPorFuente(evaluadas, anclasPorClave)
  verificar(JSON.stringify(porFuente.get(GOB)) === JSON.stringify([h('El 24 de febrero de 1821, Iturbide')]) && JSON.stringify(porFuente.get(NEM1)) === JSON.stringify([h('La alianza entre ambos dirigentes')])
      && JSON.stringify(porFuente.get(NEM3)) === JSON.stringify([h('Con la llegada del Ejército Trigarante a la Ciudad de México el 27')]) && !evaluadas.some((e) => e.fuente.includes('ejemplo.com')),
    '14a. Citas web con respaldo inequívoco: cada URL se ancla al renglón definitivo que su cited_text respalda (mismas reglas del verificador); una URL no seleccionada no aporta evidencia')
  const clave1 = evaluadas.find((e) => e.oracion.startsWith('Reactivo 9 — Respuesta correcta'))
  const insuficiente = evaluadas.find((e) => e.oracion.startsWith('El Ejército de las Tres Garantías'))
  verificar(clave1?.valida === false && clave1.ancla === null && insuficiente?.valida === false && !porFuente.get(GOB)!.includes(h('El Ejército de las Tres Garantías')),
    '14b. Un bloque con varios renglones NO se atribuye completo: la clave sin respaldo queda sin ancla y solo la explicación respaldada se ancla; evidencia insuficiente (misma fuente oficial) no ancla nada — una URL oficial no prueba el respaldo')
  const dos = evaluarEvidencias(evidenciasWeb([{ texto: `${E3} Es un tema importante para la historia de nuestro país.`, citas: bloques[0].citas }], new Set([GOB])), `${T1}\n${E3} Es un tema importante para la historia de nuestro país.`)
  verificar(!dos.evaluadas.some((e) => e.valida), '14c. Un renglón con varias afirmaciones exige respaldo de TODAS (una sin respaldo invalida su asociación)')
  // Herencia única: acervo y web con las mismas reglas (T2 real: solo cambió la opción b del reactivo 10).
  const W = (url: string, anclas?: string[], x: Record<string, unknown> = {}) => ({ tipo: 'oficial_externa' as const, titulo: 'La consumación de la Independencia — SEP', url, consultadoEn: '2026-12-24T22:41:21.975Z', ...(anclas ? { anclas } : {}), ...x })
  const A = { tipo: 'acervo' as const, identidad: 'edu:sep:nuestros-saberes-5', autoridad: 'factual' as const, titulo: 'Nuestros saberes 5', url: 'https://conocetuslibros.sep.gob.mx/x.pdf#page=220', pagina: 220, ciclo: null, edicionAnterior: false, nota: 'p. 220', consultadoEn: '2026-12-24T22:41:21.975Z', anclas: [h('El 24 de febrero de 1821, Iturbide')] }
  const previas = [A, W(GOB, porFuente.get(GOB)), W(NEM1, porFuente.get(NEM1)), W(NEM3, porFuente.get(NEM3))]
  const her = heredarFuentes(previas as never, T1, T2, null, false)
  verificar(her.heredadas.map((f) => (f.tipo === 'acervo' ? 'acervo' : f.url === GOB ? 'gob' : f.url === NEM1 ? 'nem1' : 'nem3')).join() === 'acervo,gob,nem1' && her.resumen.retiradas === 1,
    '14d. T2 real (cambiar un distractor del reactivo 10): las fuentes web y del acervo que respaldan otros reactivos intactos se conservan; solo se retira la que respaldaba la explicación del reactivo modificado')
  const sinR3 = T1.replace(E3, 'Iturbide proclamó un plan en el sur del país.')
  verificar(!heredarFuentes([W(GOB, porFuente.get(GOB))] as never, T1, sinR3, null, false).heredadas.length,
    '14e. Eliminación del contenido citado: la fuente web que solo lo respaldaba se retira')
  const hist = heredarFuentes([W(GOB), W(NEM1, [])] as never, T1, T2, null, false)
  const histConservado = heredarFuentes([W(GOB), W(NEM1, [])] as never, T1, T1, null, true)
  verificar(hist.heredadas.length === 0 && histConservado.heredadas.length === 1 && (histConservado.heredadas[0] as { url: string }).url === GOB && histConservado.heredadas[0].anclas === undefined,
    '14f. Externas históricas (sin anclas): solo con conservación íntegra o reordenamiento equivalente, sin inventarles anclas; una externa nueva sin ancla válida nunca hereda')
  // Identidad exacta: mismo título no es la misma fuente; misma URL sí.
  const c = combinarFuentes([W(NEM1, [h('La alianza entre ambos dirigentes')])] as never, [W(NEM3, [E10 && h('Con la llegada del Ejército Trigarante a la Ciudad de México el 27')], { heredada: true }), W(NEM1, [h('El 24 de febrero de 1821, Iturbide')], { heredada: true })] as never)
  verificar(c.fuentes.length === 2 && c.fusionadas === 1 && (c.fuentes[0] as { anclas?: string[] }).anclas?.length === 2 && (c.fuentes[1] as { url: string }).url === NEM3,
    '14g. Identidad exacta por URL: dos páginas con el mismo título siguen siendo dos fuentes; la misma URL se fusiona (con sus anclas), sin normalizar direcciones')
  const lect = leerFuenteOficialExterna(JSON.parse(JSON.stringify(W(GOB, [h('El 24 de febrero de 1821, Iturbide')], { heredada: true }))))
  const muchas = limitarFuentes([...Array.from({ length: 8 }, (_, i) => W(`https://www.gob.mx/x/${i}`, [])), W(GOB, [h('El 24 de febrero de 1821, Iturbide')], { heredada: true })] as never)
  verificar(lect?.heredada === true && lect.anclas?.length === 1 && muchas.fuentes.length === 8 && !muchas.fuentes.some((f) => f.tipo === 'oficial_externa' && f.heredada) && muchas.recorteFuentes === 1
      && !JSON.stringify(previas).includes('Secretaría de la Defensa') && !JSON.stringify(previas).includes('abrazo de Acatempan y la firma'),
    '14h. Persistencia: el lector compartido conserva anclas y herencia de la fuente web; límites de 8 fuentes (se retira primero la heredada); el cited_text nunca se guarda')
  // Las anclas web se calculan solo sobre el texto definitivo que se entrega y se guarda.
  const rutaChat = readFileSync('app/api/chat/route.ts', 'utf8')
  const llamadas = [...rutaChat.matchAll(/anclarFuentesWeb\((\w+)\)/g)].map((m) => m[1])
  verificar(llamadas.length === 2 && llamadas.every((a) => a === 'textoEntregado' || a === 'respuesta')
      && rutaChat.indexOf('anclarFuentesWeb(respuesta)') > rutaChat.indexOf('const respuesta = requiereConsultaOficial ? `${desenlazado')
      && rutaChat.indexOf('anclarFuentesWeb(textoEntregado)') > rutaChat.indexOf("controller.enqueue(encoder.encode(`\\n\\n[[TEXTO_FINAL:${Buffer.from(saneado"),
    '14i. Anclas web SOLO sobre el contenido definitivo (el que se entrega y se persiste, después de retirar enlaces no verificados y agregar el aviso), en las dos salidas de la ruta')
}

// ============================================================
// 15. Evidencia de páginas inspeccionadas y papel estructural (examen real 24-dic 23:07 UTC)
// ============================================================
{
  const T = readFileSync('scripts/fixtures/ediciones/r26-t1-independencia.txt', 'utf8')
  const paginas = readFileSync('scripts/fixtures/fuentes/sep-consumacion-independencia.txt', 'utf8').split(/^### /m).filter(Boolean).map((b) => { const [url, ...r] = b.split('\n'); return { url: url.trim(), legible: r.join('\n') } })
  const ren = (t: string, ini: string) => t.split('\n').find((l) => l.startsWith(ini))!
  const huella = (t: string, ini: string) => renglonesDe(t).find((r) => r.visible === normalizarRenglon(ren(t, ini)))!.huella!
  const evaluar = (t: string, ps = paginas) => evaluarEvidencias(evidenciasDeInspeccion(ps, t), t)
  const real = evaluar(T)
  const validas = real.evaluadas.filter((e) => e.valida)
  const papeles = [...new Set(validas.map((e) => e.papel))].sort().join()
  verificar(validas.length === 10 && papeles === 'clave,correcta,explicacion' && !real.evaluadas.some((e) => e.valida && (e.papel === 'distractor' || e.papel === 'opcion'))
      && validas.some((e) => e.oracion.startsWith('El 24 de febrero de 1821, Iturbide')) && validas.some((e) => e.oracion.startsWith('Las Tres Garantías')) && validas.some((e) => e.oracion.startsWith('Iturbide y Juan O')) && validas.some((e) => e.papel === 'clave' && e.oracion.startsWith('9.'))
      && real.evaluadas.filter((e) => /28 de septiembre|Acta de Independencia/.test(e.oracion)).every((e) => !e.valida),
    '15a. Caso real (páginas de la SEP mostradas en T1): explicaciones de R1, R3 y R7, la clave y la respuesta correcta de R9 (proposición con su enunciado) quedan respaldadas; R10 no (la página dice «al día siguiente», no la fecha): la coincidencia localiza, el verificador decide')
  verificar(/^candidatas=web_inspeccion:16 validas=web_inspeccion:10 papeles=correcta:4,explicacion:8,clave:4 rechazos=dato_sin_respaldo:6 anclas=10 precision_citas=0\/0 alcance=[a-z]+:\d+(?:,[a-z]+:\d+)* cobertura_factual_minima=\d+$/.test(resumenDeEvidencias(real.evaluadas)) && !/Iturbide|Iguala|1821/.test(resumenDeEvidencias(real.evaluadas)),
    '15b. Telemetría estructural: candidatas y válidas por procedencia, papeles, motivos de rechazo y anclas, solo con conteos')
  // T2 real: cambiar el distractor a) del reactivo 10 conserva ambas fuentes.
  const T2 = T.replace('a) El Plan de Iguala', 'a) La Constitución de Cádiz')
  const porFuente = anclasPorFuente(real.evaluadas, real.anclasPorClave)
  const W = (url: string) => ({ tipo: 'oficial_externa' as const, titulo: 'La consumación de la Independencia — SEP', url, consultadoEn: '2026-12-24T23:08:00.000Z', anclas: porFuente.get(url) })
  const her = heredarFuentes(paginas.map((p) => W(p.url)) as never, T, T2, null, false)
  verificar(T2 !== T && her.heredadas.length === 2 && her.heredadas.every((f) => (f.anclas?.length ?? 0) === 5) && her.resumen.retiradas === 0,
    '15c. T2 real (distractor a) del reactivo 10): las dos fuentes oficiales se CONSERVAN con sus anclas de los reactivos intactos (antes desaparecían)')
  // Eliminación del contenido respaldado: solo sobreviven las anclas de lo que queda.
  const sinR1 = T.replace(ren(T, 'El 24 de febrero de 1821, Iturbide'), 'Iturbide reunió a sus tropas.')
  const herSin = heredarFuentes(paginas.map((p) => W(p.url)) as never, T, sinR1, null, false)
  verificar(herSin.heredadas.length === 2 && herSin.heredadas.every((f) => !f.anclas!.includes(huella(T, 'El 24 de febrero de 1821, Iturbide')) && f.anclas!.length === 4),
    '15d. Eliminación del contenido respaldado: su ancla se invalida y las demás siguen')
  // Coincidencias engañosas: un distractor copiado de la página, una fecha incorrecta y una negación.
  const R2b = ren(T, 'b) ')
  const engano = T.replace(R2b, 'b) El 24 de febrero de 1821, Iturbide reunió a sus tropas en Iguala')
  const eng = evaluar(engano).evaluadas.find((e) => e.oracion.startsWith('b) El 24 de febrero'))
  const conFecha = evaluar(T.replace('El 24 de febrero de 1821, Iturbide', 'El 24 de febrero de 1822, Iturbide'))
  const fecha = conFecha.evaluadas.find((e) => e.oracion.startsWith('El 24 de febrero de 1822'))
  const negado = evaluar(T.replace('El 24 de febrero de 1821, Iturbide reunió', 'El 24 de febrero de 1821, Iturbide no reunió')).evaluadas.find((e) => e.oracion.includes('Iturbide no reunió'))
  verificar(eng?.valida === false && eng.papel === 'distractor' && eng.motivo === 'distractor' && (fecha === undefined || fecha.valida === false) && !conFecha.evaluadas.some((e) => e.valida && e.oracion.includes('1822')) && negado?.valida === false && negado.motivo === 'polaridad',
    '15e. Coincidencia engañosa: un distractor copiado de la página NUNCA recibe respaldo; con una fecha incorrecta el renglón ni siquiera es candidato (sin respaldo); una afirmación negada con la misma frase de la fuente se rechaza (polaridad)')
  // Pregunta negada: su respuesta correcta no es una proposición verificable.
  const NEG = '📝 EXAMEN\n\n✏️ REACTIVOS\n\n1. ¿Cuál NO fue una de las Tres Garantías del Plan de Iguala?\n\na) La Religión católica\nb) La Independencia\nc) La Libertad de imprenta\nd) La Unión\n\n📋 CLAVE\n\n1. Respuesta: c) La Libertad de imprenta\nLa Libertad de imprenta no formaba parte de las Tres Garantías.\n'
  const rn = renglonesEstructurales(NEG)
  verificar(rn.find((r) => r.visible.startsWith('c) La Libertad'))?.motivo === 'negacion' && rn.find((r) => r.visible.startsWith('1. Respuesta'))?.motivo === 'negacion' && rn.find((r) => r.visible.startsWith('a) La Religión'))?.papel === 'distractor'
      && rn.find((r) => r.visible.startsWith('1. ¿Cuál NO'))?.motivo === 'sin_afirmacion' && rn.filter((r) => r.papel === 'clave').every((r) => !/^10?\b|^1\./.test(r.proposicion ?? '')),
    '15f. Papeles con el lector canónico: en una pregunta negada la respuesta correcta y su clave no son proposiciones verificables; las opciones incorrectas son distractores; una pregunta sin datos no es afirmación; el número de cabecera nunca se toma como dato')
  // Distintos dominios con citas declaradas del acervo (mismo contrato).
  const MAT = '📝 EXAMEN\n\n✏️ REACTIVOS\n\n1. ¿Qué fracción es equivalente a 2/4?\n\na) 1/3\nb) 4/8\nc) 3/4\n\n📋 CLAVE\n\n1. Respuesta: b) 4/8\nAl multiplicar el numerador y el denominador de 2/4 por 2 se obtiene la fracción equivalente 4/8.\n'
  const CIE = '📝 ACTIVIDAD\n\n✏️ REACTIVOS\n\n1. ¿Qué proceso convierte el agua líquida en vapor?\n\na) Condensación\nb) Evaporación\nc) Precipitación\n\n📋 CLAVE\n\n1. Respuesta: b) Evaporación\nLa evaporación ocurre cuando el calor del Sol convierte el agua líquida en vapor.\n'
  const LEN = 'Las fábulas son relatos breves protagonizados por animales.\nLa moraleja es la enseñanza que deja una fábula al final del relato.\n'
  const A = (clave: string, oracion: string, respaldo: string) => ({ clave, fuente: `edu:sep:x@${clave}`, procedencia: 'acervo' as const, oracion, respaldo })
  const FM = 'Las fracciones equivalentes representan la misma cantidad: al multiplicar el numerador y el denominador de 2/4 por 2 se obtiene 4/8.'
  const FC = 'El calor del Sol hace que el agua líquida se evapore y se convierta en vapor de agua en la atmósfera.'
  const FL = 'Las fábulas terminan con una moraleja, que es la enseñanza que deja el relato.'
  const mat = evaluarEvidencias([A('E1', ren(MAT, 'Al multiplicar'), FM), A('E2', 'b) 4/8', FM)], MAT)
  const matMal = evaluarEvidencias([A('E1', ren(MAT, 'Al multiplicar'), FM), A('E1', 'a) 1/3', FM)], MAT)
  const cie = evaluarEvidencias([A('E1', ren(CIE, 'La evaporación ocurre'), FC), A('E2', 'a) Condensación', FC)], CIE)
  const len = evaluarEvidencias([A('E1', ren(LEN, 'La moraleja'), FL)], LEN)
  const inventada = evaluarEvidencias([A('E9', ren(LEN, 'La moraleja'), '')], LEN)
  verificar(mat.evaluadas.every((e) => e.valida) && !!mat.evaluadas[0].ancla && mat.evaluadas[1].papel === 'correcta' && mat.evaluadas[1].ancla === null && matMal.evaluadas[0].valida && !!matMal.evaluadas[0].ancla && !matMal.evaluadas[1].valida && matMal.evaluadas[1].motivo === 'distractor' && !matMal.evaluadas[1].ancla
      && cie.evaluadas[0].valida && cie.evaluadas[1].valida === false && cie.evaluadas[1].motivo === 'distractor' && len.evaluadas[0].valida && len.evaluadas[0].papel === 'fuera'
      && inventada.evaluadas[0].valida === false && inventada.evaluadas[0].motivo === 'clave inexistente',
    '15g. Matemáticas, ciencias y lenguajes: explicaciones y respuestas correctas respaldadas (una respuesta tan breve como «b) 4/8» se valida como proposición, pero no se ancla); una cita en un distractor se rechaza sin anular la cita legítima de la misma fuente en la explicación; una clave inventada se sigue rechazando')
}

// ============================================================
// 12. Anclas de evidencia (puro): identidad, creación, correspondencia, herencia y límites
// ============================================================
{
  const V = readFileSync('scripts/fixtures/ediciones/r24-t2b-siete-reactivos-con-nota.txt', 'utf8')
  const h1 = (t: string) => renglonesDe(t)[0].huella
  const linea = (t: string, inicio: string) => t.split('\n').find((l) => l.startsWith(inicio))!
  const huellaDe = (t: string, inicio: string) => renglonesDe(t).find((r) => r.visible === normalizarRenglon(linea(t, inicio)))!.huella!
  // Identidad: SHA-256 completo versionado; normalización conservadora.
  const base = 'El agua del río se evapora con el calor del Sol'
  verificar(/^1:[0-9a-f]{64}$/.test(h1(base)!) && h1('El agua del río se evapora con el calor del Sol') === h1('El agua del rí́o'.replace('í́', 'í') + ' se evapora con el calor del Sol') && h1(base.normalize('NFD')) === h1(base)
      && h1('El  agua del río\tse evapora con el calor del Sol [E1]') === h1(base) && h1('a) Condensación') === null,
    '12a. Identidad «1:» + SHA-256 completo; NFC, espacios y marcas de cita equivalentes; un renglón con poco contenido no se ancla')
  verificar(h1('El agua del rio se evapora con el calor del Sol') !== h1(base) && h1('El agua del río no se evapora con el calor del Sol') !== h1(base)
      && h1('Multiplicar 3 por 4 da 12 como suma repetida') !== h1('Multiplicar 3 por 4 da 13 como suma repetida') && h1('Resultado de 3 × 4 es doce en total') !== h1('Resultado de 3 + 4 es doce en total')
      && renglonesDe(V).some((r) => r.normal.includes('3 + 3 + 3 + 3 = 12')) && renglonesDe(V).some((r) => r.normal.startsWith('___ #. ¿Qué proceso ocurre')) && renglonesDe(V).some((r) => r.normal.startsWith('Pregunta # — Respuesta correcta: b) Condensación')),
    '12b. Acentos, negaciones, cifras y operadores cambian la identidad; solo el número de cabecera del reactivo y de su clave se sustituye (las cifras del contenido se conservan)')
  // Creación: solo citas aceptadas, con renglón único en el contenido definitivo.
  const R1 = linea(V, '___ 1.'), K2 = linea(V, 'Cuando el vapor de agua caliente'), R3 = linea(V, '___ 3.')
  const citas = [{ clave: 'E1', oracion: R1 }, { clave: 'E2', oracion: K2.slice(0, 120) }, { clave: 'E3', oracion: R3 }, { clave: 'E4', oracion: 'Un borrador que no quedó en el documento definitivo.' }, { clave: 'E5', oracion: 'Multiplicar 3 por 4 da como resultado 12' }]
  const creadas = anclasDeCitas(citas, new Set(['E1', 'E2', 'E4', 'E5']), V)
  verificar(creadas.get('E1')?.[0] === huellaDe(V, '___ 1.') && creadas.get('E2')?.[0] === huellaDe(V, 'Cuando el vapor de agua caliente') && !creadas.has('E3') && !creadas.has('E4') && !creadas.has('E5') && creadas.size === 2,
    '12c. Anclas SOLO de citas aceptadas presentes en el definitivo: una cita rechazada, un borrador ausente o una oración que aparece en dos renglones no se anclan')
  const hR1 = huellaDe(V, '___ 1.'), hK2 = huellaDe(V, 'Cuando el vapor de agua caliente'), hR3 = huellaDe(V, '___ 3.'), hR5 = huellaDe(V, '___ 5.'), hP = huellaDe(V, 'Que las alumnas'), hPts = huellaDe(V, 'Cada reactivo correcto vale'), hMax = huellaDe(V, 'Puntaje máximo')
  const todas = [hR1, hK2, hR3, hR5, hP, hPts, hMax]
  const vig = (anterior: string, nuevo: string, plan: Parameters<typeof anclasVigentes>[3] = null, a = todas) => anclasVigentes(a, anterior, nuevo, plan)
  // Anexo (sin plan): el contenido original intacto conserva sus anclas; lo actualizado no.
  const ANEXO = V.replace('\n📊 PUNTAJE', '___ 8. ¿Qué forma el vapor de agua al enfriarse en el cielo?\n\na) Nubes\nb) Piedras\nc) Arena\nd) Hojas\n\n📊 PUNTAJE').replace('Total de reactivos: 7', 'Total de reactivos: 8').replace('Puntaje máximo: 14 puntos', 'Puntaje máximo: 16 puntos')
  const anexo = vig(V, ANEXO)
  verificar(JSON.stringify(anexo.vigentes) === JSON.stringify([hR1, hK2, hR3, hR5, hP, hPts]) && anexo.invalidadas === 1,
    '12d. Anexo: las anclas del contenido original intacto se conservan (reactivos, clave, propósito, valor por reactivo); el puntaje máximo actualizado se invalida')
  // Eliminación del renglón citado y traslado a otro fragmento idéntico.
  const sinR3 = V.replace(R3, '___ 3. ¿Cómo se llama el proceso por el que el agua de las nubes cae al suelo?')
  const trasladado = V.replace(`${K2}\n`, '').replace('Pregunta 3 — Respuesta correcta: d) Precipitación\n', `Pregunta 3 — Respuesta correcta: d) Precipitación\n${K2}\n`)
  const repetido = V.replace('a) Transpiración', `${R1.replace('___ 1. ', '')}`).replace(R1, R1)
  const dupl = V.replace('📊 PUNTAJE', `${K2}\n\n📊 PUNTAJE`)
  verificar(!vig(V, sinR3).vigentes.includes(hR3) && vig(V, sinR3).vigentes.includes(hR1) && !vig(V, trasladado).vigentes.includes(hK2) && vig(V, trasladado).vigentes.includes(hR1)
      && vig(V, dupl).ambiguas === 1 && !vig(V, dupl).vigentes.includes(hK2) && !vig(V, repetido).vigentes.includes(hR3) && vig(V, repetido).vigentes.includes(hR1),
    '12e. Renglón citado modificado → su ancla se invalida (las demás siguen); un renglón trasladado a OTRO reactivo no conserva el respaldo; un renglón idéntico en dos zonas es ambiguo y se invalida')
  // Reordenamiento sin plan (edición completa que mueve un reactivo con el mismo contenido).
  const bloque = (t: string, k: number) => t.slice(t.indexOf(`___ ${k}.`), t.indexOf(`___ ${k + 1}.`))
  const clave = (t: string, k: number) => t.slice(t.indexOf(`Pregunta ${k} —`), t.indexOf(`Pregunta ${k + 1} —`))
  const reordenado = V.replace(bloque(V, 1) + bloque(V, 2), bloque(V, 2).replace('___ 2.', '___ 1.') + bloque(V, 1).replace('___ 1.', '___ 2.'))
    .replace(clave(V, 1) + clave(V, 2), clave(V, 2).replace('Pregunta 2 —', 'Pregunta 1 —') + clave(V, 1).replace('Pregunta 1 —', 'Pregunta 2 —'))
  verificar(vig(V, reordenado).vigentes.includes(hR1) && vig(V, reordenado).vigentes.includes(hK2) && vig(V, reordenado).vigentes.includes(hR3), '12f. Edición completa que reordena reactivos: el mismo reactivo (por su enunciado) conserva sus anclas sin depender del número')
  // Con el plan del motor de edición parcial: zonas y mapeo.
  const plan = (alcance: unknown) => { const d = planificarEdicion(V, alcance as never); return d.via === 'parches' ? d.plan : null }
  // (Sin la nota final, que menciona «el reactivo 7»: el motor rechaza renumerar referencias cruzadas.)
  const VS = V.replace(/\n---\n\nMaestro[^\n]*\n/, '\n')
  const dS = planificarEdicion(VS, { cambios: [{ operacion: 'eliminar', objetivo: ['R3'] }] } as never)
  const ELIMINAR = dS.via === 'parches' ? dS.plan : null
  const eliminado = ELIMINAR && ensamblarEdicion(VS, ELIMINAR, {})
  const MOVER = plan({ cambios: [{ operacion: 'mover', objetivo: ['R5'], destino: { antesDe: 'R2' } }] })
  const movido = MOVER && ensamblarEdicion(V, MOVER, {})
  const CORREGIR = plan({ cambios: [{ operacion: 'corregir', objetivo: ['R2'], aspecto: 'explicacion' }] })
  const zona = CORREGIR?.generar[0]
  const corregido = CORREGIR && zona && ensamblarEdicion(V, CORREGIR, { [zona.unidad]: V.slice(zona.inicio, zona.fin) })
  const ok = (x: unknown): x is { texto: string } => !!x && typeof x === 'object' && 'texto' in x
  verificar(ok(eliminado) && !vig(VS, eliminado.texto, ELIMINAR).vigentes.includes(hR3) && vig(VS, eliminado.texto, ELIMINAR).vigentes.includes(hR5) && vig(VS, eliminado.texto, ELIMINAR).vigentes.includes(hK2) && eliminado.texto.includes('___ 4. El agua que cae como lluvia'),
    '12g. Eliminación (plan): el ancla del reactivo eliminado se invalida; las de los reactivos renumerados (R5 → R4) y su clave se conservan')
  verificar(ok(movido) && [hR1, hK2, hR3, hR5, hP].every((h) => vig(V, movido.texto, MOVER).vigentes.includes(h)) && movido.texto.indexOf('El agua que cae como lluvia') < movido.texto.indexOf('Las nubes se forman'),
    '12h. Reordenamiento (mover R5 antes de R2): todas las anclas de los reactivos trasladados con su mismo contenido se conservan')
  verificar(ok(corregido) && !vig(V, corregido.texto, CORREGIR).vigentes.includes(hK2) && vig(V, corregido.texto, CORREGIR).vigentes.includes(hR1) && corregido.texto === V
      && vig(V, V, { ...CORREGIR!, huella: 'otra' }).vigentes.length === 0,
    '12i. Zona regenerada: su ancla se invalida aunque el texto generado sea idéntico (nunca se traslada el respaldo); las demás siguen; un plan de otro snapshot no prueba nada')
  // Dependencia contextual: un renglón intacto pierde su respaldo si cambió el contexto de su reactivo.
  const R2 = linea(V, '___ 2.')
  const enunciado = V.replace(R2, '___ 2. Cuando el vapor de agua se enfría en la atmósfera forma gotitas de agua. ¿Cómo se llama este proceso del ciclo?')
  const respuesta = V.replace('Pregunta 2 — Respuesta correcta: b) Condensación', 'Pregunta 2 — Respuesta correcta: a) Evaporación')
  const opcion = V.replace('d) Infiltración', 'd) Fusión')
  const ENUNCIADO = plan({ cambios: [{ operacion: 'corregir', objetivo: ['R2'], aspecto: 'enunciado' }] })
  const zE = ENUNCIADO?.generar.find((g) => g.unidad === 'R2')
  // (El motor también regenera la clave como dependencia: se entrega idéntica, la explicación queda intacta.)
  const zC = ENUNCIADO?.generar.find((g) => g.unidad === 'R2.clave')
  const conEnunciado = ENUNCIADO && zE && ensamblarEdicion(V, ENUNCIADO, { R2: V.slice(zE.inicio, zE.fin).replace(R2, '___ 2. Cuando el vapor de agua se enfría en la atmósfera forma gotitas de agua. ¿Cómo se llama este proceso del ciclo?'), ...(zC ? { 'R2.clave': V.slice(zC.inicio, zC.fin) } : {}) })
  const sinK2 = (nuevo: string, p: Parameters<typeof anclasVigentes>[3] = null) => !vig(V, nuevo, p, [hK2, hR1]).vigentes.includes(hK2) && vig(V, nuevo, p, [hK2, hR1]).vigentes.includes(hR1)
  verificar(sinK2(enunciado) && sinK2(respuesta) && sinK2(opcion) && ok(conEnunciado) && conEnunciado.texto.includes(K2) && sinK2(conEnunciado.texto, ENUNCIADO),
    '12n. Contexto: con la explicación de R2 INTACTA, su ancla se invalida si cambió el enunciado (edición completa y zona del motor), la respuesta correcta o una opción; los demás reactivos conservan las suyas')

  // Herencia: históricas con la política de siempre; nuevas sin ancla sin derechos.
  const F = (identidad: string, x: Record<string, unknown> = {}) => ({ tipo: 'acervo' as const, identidad, autoridad: 'factual' as const, titulo: `Fuente ${identidad}`, url: 'https://conocetuslibros.sep.gob.mx/x.pdf#page=3', pagina: 3, ciclo: null, edicionAnterior: false, nota: 'p. 3', consultadoEn: '2026-12-24T12:00:00.000Z', ...x })
  const previas = [F('edu:a:historica'), F('edu:b:sin-ancla', { anclas: [] }), F('edu:c:anclada', { anclas: [hR1, hR3] }), F('edu:d:perdida', { anclas: [hR3] })]
  const h = heredarFuentes(previas as never, V, sinR3, null, true)
  const hNo = heredarFuentes(previas as never, V, sinR3, null, false)
  verificar(h.heredadas.map((f) => `${(f as { identidad: string }).identidad}:${f.anclas === undefined ? 'historica' : f.anclas.length}:${f.heredada}`).join() === 'edu:a:historica:historica:true,edu:c:anclada:1:true' && h.resumen.sinAncla === 1 && h.resumen.retiradas === 2
      && hNo.heredadas.map((f) => (f as { identidad: string }).identidad).join() === 'edu:c:anclada',
    '12j. Herencia: la histórica sigue su política de siempre (sin inventarle anclas); la nueva sin ancla no hereda; la anclada conserva solo sus anclas vigentes; la que pierde todas se retira')
  const nueva = F('edu:c:anclada', { anclas: ['1:' + 'a'.repeat(64)] })
  const c = combinarFuentes([nueva] as never, h.heredadas)
  verificar(c.fuentes.length === 2 && c.fusionadas === 1 && !c.fuentes[0].heredada && JSON.stringify(c.fuentes[0].anclas) === JSON.stringify(['1:' + 'a'.repeat(64), hR1]) && (c.fuentes[1] as { identidad: string }).identidad === 'edu:a:historica',
    '12k. Fusión sin duplicar: la fuente citada de nuevo absorbe las anclas de su equivalente heredada; la histórica queda al final')
  const muchas = Array.from({ length: 8 }, (_, i) => F(`edu:n:${i}`, { anclas: Array.from({ length: 14 }, (_, j) => `1:${(i * 100 + j).toString(16).padStart(64, '0')}`) }))
  const comb = combinarFuentes(muchas as never, [F('edu:h:x', { anclas: [hR1], heredada: true })] as never)
  const lim = limitarFuentes(comb.fuentes)
  const grande = limitarFuentes(muchas.map((f) => ({ ...f, titulo: 'x'.repeat(2600), anclas: (f as unknown as { anclas: string[] }).anclas.slice(0, 12) })) as never)
  verificar(comb.recorteAnclas === 8 * 2 && comb.fuentes.every((f) => (f.anclas?.length ?? 0) <= 12) && lim.recorteFuentes === 1 && lim.fuentes.length === MAXIMO_FUENTES && !lim.fuentes.some((f) => f.tipo === 'acervo' && f.heredada)
      && JSON.stringify(lim.fuentes).length < 16_000 && grande.recorteAnclas > 0 && JSON.stringify(grande.fuentes).length <= 24_000 && grande.fuentes.every((f) => f.tipo !== 'acervo' || Array.isArray(f.anclas)),
    '12l. Límites deterministas: 12 anclas por fuente, 8 fuentes (se retira primero la heredada) y tamaño acotado (se retiran anclas desde la última; la fuente queda sin derechos de herencia, nunca histórica)')
  const conAnclas = leerFuenteConfirmada(JSON.parse(JSON.stringify(F('edu:c:anclada', { anclas: [hR1, hR1] }))))
  verificar((conAnclas as { anclas?: string[] })?.anclas?.length === 1 && (leerFuenteConfirmada(F('edu:c:x', { anclas: [hR1, 'falsa'] })) as { anclas?: string[] })?.anclas?.length === 0
      && (leerFuenteConfirmada(F('edu:c:x', { anclas: Array(13).fill(hR1) })) as { anclas?: string[] })?.anclas?.length === 0 && (leerFuenteConfirmada(F('edu:c:x')) as { anclas?: string[] }) !== null && !('anclas' in (leerFuenteConfirmada(F('edu:c:x')) as object)),
    '12m. Lector compartido: conserva anclas válidas (sin duplicados); una lista inválida o excedida queda vacía (sin derechos), nunca histórica; sin el campo sigue siendo histórica')
}

// ============================================================
// 10. Ajuste tras la prueba real en iPhone: normalización, unidades de cita
//     e instrucciones (generales, sin reglas por tema)
// ============================================================
const iphone: [string, string[]][] = [
  ['¿Cuándo se proclamó el Plan de Iguala?', ['proclamo', 'plan', 'iguala']],
  ['¿El humo es un gas? Explícamelo para secundaria.', ['humo', 'gas']],
  ['Explícame la compresibilidad de sólidos, líquidos y gases.', ['compresibilidad', 'solidos', 'liquidos', 'gases']],
  ['Hazme un examen de 5 preguntas sobre la Independencia de México para quinto de primaria.', ['independencia', 'mexico']],
  ['Explícame cómo funciona la blockchain.', ['blockchain']],
]
const malTerminos = iphone.filter(([m, t]) => JSON.stringify(terminosDeConsulta(m)) !== JSON.stringify(t)).map(([m]) => `${m} → ${terminosDeConsulta(m).join(',')}`)
verificar(!malTerminos.length, `10a. Redacciones reales del iPhone: términos de tema correctos («explícamelo» ya no es un término)${malTerminos.length ? ` — ${malTerminos.join(' | ')}` : ''}`)
const conservar = ['chocolate', 'importante', 'diente', 'cometa', 'muestra', 'cuenta', 'ayuda', 'lectura', 'cuento', 'presente']
verificar(conservar.every((w) => !esVerboConversacional(w)) && ['cuentame', 'ensenamelo', 'muestrame', 'hazlo', 'dimelo', 'explicale', 'resumelo'].every(esVerboConversacional)
  && terminosDeConsulta('Cuéntame sobre la muestra de suelo y la cuenta regresiva').join() === 'muestra,suelo,cuenta,regresiva',
  '10b. Verbos conversacionales con pronombre se descartan; sustantivos homógrafos («muestra», «cuenta», «ayuda») y palabras terminadas en -te/-me se conservan')
verificar(coinciden('humo', 'humos') && coinciden('gas', 'gases') && coinciden('pais', 'paises') && coinciden('luz', 'luces') && coinciden('animal', 'animales')
  && !coinciden('plan', 'planas') && !coinciden('iguala', 'iguales') && !coinciden('sol', 'solidos') && !coinciden('mes', 'me') && formas('gas').length === 1,
  '10c. Misma normalización en consulta y fragmentos: singular y plural regulares; sin coincidencias falsas por raíz')
verificar(terminosPresentes('Contaminantes: polvo, humos y gases ajenos a la atmósfera.', ['humo', 'gas']).length === 2 && terminosPresentes('Caras planas iguales en un prisma', ['plan', 'iguala']).length === 0 && terminosPresentes('El Sol ilumina los sólidos', ['sol']).join() === 'sol',
  '10d. Pertinencia con plurales («humos y gases» respalda humo + gas) y sin falsos positivos')
const unidades = (t: string) => quitarCitasAcervo(t).citas
const parrafo = unidades('La compresibilidad es mayor en los gases. Los líquidos también pueden comprimirse, aunque en menor medida. [E1]\nOtro párrafo.')
const reactivos = unidades('1. ¿Quién promulgó el Plan de Iguala en 1821? [E1]\n2. ¿En qué año inició la guerra de Independencia?\n')
const enRenglon = unidades('Iturbide proclamó el Plan de Iguala en 1821.\n[E1]')
verificar(/compresibilidad[\s\S]*menor medida/.test(parrafo[0].oracion) && reactivos.length === 1 && /Plan de Iguala en 1821/.test(reactivos[0].oracion) && !/guerra/.test(reactivos[0].oracion) && /Iguala en 1821/.test(enRenglon[0].oracion),
  '10e. Unidades de cita: párrafo completo, solo su reactivo y, con la clave en el renglón siguiente, la unidad anterior')
const frag = [pieza('E1', 'Compresibilidad. Es la disminución del volumen de la materia al someterla a una presión. Esta propiedad se presenta sobre todo en los gases. Los líquidos también pueden comprimirse, aunque en menor medida.')]
const pOk = validarCitas([{ clave: 'E1', oracion: 'La compresibilidad se presenta sobre todo en los gases. Los líquidos también pueden comprimirse, aunque en menor medida.' }], frag)
const pMal = validarCitas([{ clave: 'E1', oracion: 'Los gases se comprimen fácilmente. El gas LP se comprime 250 veces para guardarlo en tanques.' }], frag)
const rMal = validarCitas([{ clave: 'E1', oracion: '1. ¿Quién promulgó el Plan de Iguala en 1820?' }], [pieza('E1', IGUALA)])
verificar(pOk.validas.has('E1') && !pMal.validas.size && /250/.test(pMal.descartadas[0].motivo) && !rMal.validas.size,
  '10f. Un párrafo citado se valida oración por oración: un dato de otra oración del párrafo sin respaldo descarta la cita; un reactivo con año erróneo también')
verificar(/Cuando un fragmento DICE lo que afirmas, escribe su clave/.test(bloque) && /al final de la oración o del párrafo que lo afirma/.test(bloque) && /Usa SOLO las claves de esta lista, tal como aparecen: nunca crees otras/.test(bloque)
    && /si citas, escribe la clave al final del renglón de la explicación de la respuesta/.test(bloque) && /nunca en una opción incorrecta ni en una pregunta/.test(bloque) && /prevalece el fragmento, dentro de su contexto/.test(bloque) && !/SOLO si/.test(bloque),
  '10g. Instrucción de cita en positivo: en la oración o párrafo que afirma el dato; en materiales, en la explicación (o la respuesta correcta), nunca en una opción incorrecta ni en una pregunta; solo claves de la lista; prioridad de la evidencia pertinente')
verificar(/con claridad y naturalidad, sin muletillas de duda/.test(INSTRUCCION_PRECISION_EDUCATIVA) && /excepción relevante/.test(INSTRUCCION_PRECISION_EDUCATIVA) && INSTRUCCION_PRECISION_EDUCATIVA.length < 800
  && /Precisión en TODA generación educativa \(con o sin acervo\)\.\n\s+contextoEnriquecido \+= `\\n\\n\$\{INSTRUCCION_PRECISION_EDUCATIVA\}`/.test(readFileSync('app/api/chat/route.ts', 'utf8')) && /una sola respuesta defendible/.test(INSTRUCCION_PRECISION_EDUCATIVA),
  '10h. Precisión en todo turno educativo con tema (con o sin evidencia), breve y sin volver inseguro al asistente')

// ============================================================
// 11. A1 fuentes agrupadas, A2 prioridad por nivel, A3 detector de riesgo
// ============================================================
const fa = (pagina: number, ciclo = '2023-2024', identidad = 'edu:sep:nuestros-saberes-5') => ({ tipo: 'acervo' as const, identidad, autoridad: 'factual' as const, titulo: 'Nuestros saberes 5° — SEP', url: `https://conocetuslibros.sep.gob.mx/ns5.pdf#page=${pagina}`, pagina, ciclo, edicionAnterior: true, nota: `p. ${pagina} · edición del ciclo ${ciclo} (anterior al ciclo vigente 2026-2027)`, consultadoEn: '2026-12-21T12:00:00.000Z' })
const fuentesA1 = [fa(138), fa(136), { ...fa(148, '2025-2026', 'edu:sep:nuestros-saberes-6'), titulo: 'Nuestros saberes 6° — SEP', url: 'https://conocetuslibros.sep.gob.mx/ns6.pdf#page=148' }, { tipo: 'oficial_externa' as const, titulo: 'SEP', url: 'https://www.gob.mx/sep', consultadoEn: '2026-12-21T12:00:00.000Z' }]
const filas = filasDeEnlaces(fuentesConEnlace(fuentesA1))
const g1 = filas[0]
verificar(filas.length === 3 && g1.tipo === 'grupo' && g1.enlaces.map((e) => e.etiqueta).join() === 'p. 136,p. 138' && g1.nota === 'edición del ciclo 2023-2024 (anterior al ciclo vigente 2026-2027) · referencia consultada' && filas[2].tipo === 'enlace',
  '11a. A1: fuentes agrupadas por documento y edición (un título, un enlace por página en orden), con la clase de la fuente en su nota; las demás fuentes, un enlace cada una')
const html = renderToStaticMarkup(createElement(FuentesVerificadas, { fuentes: fuentesA1 }))
verificar((html.match(/Nuestros saberes 5° — SEP<\/span>/g) ?? []).length === 1 && html.includes('href="https://conocetuslibros.sep.gob.mx/ns5.pdf#page=136"') && html.includes('href="https://conocetuslibros.sep.gob.mx/ns5.pdf#page=138"') && /text-blue-600/.test(html) && (html.match(/anterior al ciclo vigente/g) ?? []).length === 2,
  '11b. A1: el título y la edición aparecen una vez por documento; enlaces azules por página, sin URLs nuevas')
const panel = readFileSync('components/Asistente/AsistentePanel.tsx', 'utf8')
verificar(/\(esDoc \|\| !m\.texto \|\| esAvisoTecnicoDeArchivo\(m\.texto\)\) && \([\s\S]{0,120}<FuentesVerificadas fuentes=\{m\.fuentesConfirmadas\} \/>/.test(panel) && !/VistaPreviaDocumento[^>]*fuentes/.test(panel),
  '11c. A1: en documentos, las fuentes van fuera de la vista previa y de la tarjeta (no se imprimen, copian ni descargan)')
verificar(JSON.stringify(contextoExplicito('Examen para tercero de secundaria')) === JSON.stringify({ nivel: 'secundaria', grado: 3, fase: 6 }) && JSON.stringify(contextoExplicito('para quinto de primaria')) === JSON.stringify({ nivel: 'primaria', grado: 5, fase: 5 })
  && JSON.stringify(contextoExplicito('actividad para primaria')) === JSON.stringify({ nivel: 'primaria', grado: null, fase: null }) && contextoExplicito('Explícame la fotosíntesis').nivel === null
  && JSON.stringify(contextoDelGrupo(['primaria'], '3° A', 4)) === JSON.stringify({ nivel: 'primaria', grado: 3, fase: 4 }) && contextoDelGrupo(['primaria', 'secundaria'], '3', null).nivel === null,
  '11d. A2: contexto explícito del mensaje (nivel, grado, fase) y, si no lo hay, el del grupo activo')
const fr2 = (identidad: string, niveles: string[], grados: number[], fases: number[], texto: string, puntaje = 5) => ({ fragmento_id: 1, identidad, titulo: identidad, institucion: 'SEP', autoridad: 'factual' as const, ciclo: null, pagina: 1, encabezado: identidad, texto, url: 'https://x.gob.mx/a.pdf#page=1', niveles, grados, fases, puntaje })
const T2 = ['compresibilidad', 'gases']
const m3 = fr2('m3', ['primaria'], [3], [4], 'La compresibilidad es mayor en los gases.', 3)
const m5 = fr2('m5', ['primaria'], [5], [5], 'La compresibilidad se presenta en los gases.', 9)
const m5b = fr2('m5b', ['primaria'], [5], [5], 'Los gases tienen compresibilidad alta.', 8)
const msec = fr2('msec', ['secundaria'], [2], [6], 'Los gases son compresibles; la compresibilidad se explica con el modelo cinético.', 20)
const soloNs3 = fr2('ns3x', ['primaria'], [3], [4], 'Los gases ocupan todo el recipiente.', 30)
const ctx3 = { nivel: 'primaria' as const, grado: 3, fase: 4 }
verificar(priorizarPorNivel([m5, msec, m3, m5b], T2, ctx3, 4).map((f) => f.identidad).join() === 'm3,m5,m5b' && priorizarPorNivel([msec, m5, soloNs3], T2, ctx3, 4).map((f) => f.identidad).join() === 'm5,msec,ns3x'
  && priorizarPorNivel([fr2('nasa', ['primaria', 'secundaria'], [], [], 'La compresibilidad de los gases.', 1), msec, m5], T2, ctx3, 4).map((f) => f.identidad).join() === 'nasa,m5',
  '11e. A2: entre fragmentos pertinentes, primero los del grado de destino, luego complementos del mismo nivel y solo después otros niveles; uno poco pertinente nunca desplaza a uno pertinente; un documento de varios niveles cuenta como del nivel')
const examen = ['📝 EXAMEN', 'Fase: Fase 5', 'Campo Formativo: Ética, Naturaleza y Sociedades', 'Instrucciones: lee con atención y responde.', '1. ¿Quién firmó el Plan de Iguala? (2 puntos)', 'a) Hidalgo', 'b) Iturbide', 'Respuesta: ______________', 'Puntaje total: 10', 'EVALUACIÓN',
  'El Plan de Iguala se proclamó el 24 de febrero de 1821.', 'Todos los gases son invisibles.', 'Si lo puedes ver, no es solo gas.', 'El agua hierve cuando recibe suficiente calor.', 'El agua hierve a 100 °C al nivel del mar.'].join('\n')
const af = afirmacionesDe(examen)
verificar(af.length === 5 && !af.some((x) => /EXAMEN|Fase|Instrucciones|¿|Hidalgo|Respuesta|Puntaje|EVALUACI/.test(x)),
  '11f. A3: encabezados, rótulos, instrucciones, preguntas, opciones, espacios y puntajes no cuentan como afirmaciones')
verificar(senalesDe('Todos los gases son invisibles.').join() === 'absoluto' && senalesDe('Si lo puedes ver, no es solo gas.').includes('condicional') && senalesDe('El Plan de Iguala se proclamó el 24 de febrero de 1821.').join() === 'cifra'
  && senalesDe('El agua hierve a 100 °C al nivel del mar.').includes('tecnico') && senalesDe('El agua hierve cuando recibe suficiente calor.').length === 0 && senalesDe('La fórmula del agua es H2O.').includes('tecnico'),
  '11g. A3: señales generales (absolutos, condicionales, cifras y fechas, detalles técnicos); una afirmación llana no es riesgo')
const citasA3 = [{ clave: 'E1', oracion: 'El Plan de Iguala se proclamó el 24 de febrero de 1821.' }, { clave: 'E2', oracion: 'Todos los gases son invisibles.' }]
const an = analizarRiesgo(examen, citasA3, new Set(['E1']))
const met = metricasPrecision(an)
const linea = lineaPrecision(met, { ruta: 'chat', evidencia: 2 })
verificar(met.afirmaciones === 5 && met.porRespaldo.cita_aceptada.afirmaciones === 1 && met.porRespaldo.cita_aceptada.conRiesgo === 1 && met.porRespaldo.cita_rechazada.afirmaciones === 1 && met.porRespaldo.sin_respaldo.afirmaciones === 3 && met.conRiesgo === 4
  && /^\[PRECISION\] ruta=chat evidencia=2 afirmaciones=5 con_riesgo=4 /.test(linea) && !/Iguala|gases|agua/.test(linea),
  '11h. A3: respaldo por cita aceptada, rechazada o ninguno; una cita aceptada sigue contando su riesgo; la línea de registro solo lleva conteos')
const rutaA3 = readFileSync('app/api/chat/route.ts', 'utf8')
verificar((rutaA3.match(/observarPrecision\(/g) ?? []).length === 2 && /catch \{ \/\* observación: nunca afecta el turno \*\/ \}/.test(rutaA3) && !/openai|anthropic|messages\.create/i.test(readFileSync('lib/acervo/riesgo.ts', 'utf8')),
  '11i. A3: el detector corre en el chat y en documentos, en observación (nunca afecta el turno) y sin IA')

// ============================================================
// 9. Descarga segura: SSRF, TLS y redirecciones (tras los cambios de F1)
// ============================================================
;(async () => {
const falso = (pasos: { estado: number; location?: string; tipo?: string }[]) => { let i = 0; return async (): Promise<RespuestaCruda> => { const p = pasos[Math.min(i++, pasos.length - 1)]; return { estado: p.estado, encabezados: { location: p.location, 'content-type': p.tipo ?? 'text/html' }, cuerpo: [Buffer.from('ok')], cancelar: () => {} } } }
const error = async (f: () => Promise<unknown>) => { try { await f(); return 'sin_error' } catch (e) { return (e as { codigo?: string; code?: string }).codigo ?? (e as Error).message } }
const opc = { hosts: new Set(['conocetuslibros.sep.gob.mx']), tiposPermitidos: /html|pdf/ }
const resultados = await Promise.all([
  error(() => descargarSeguro('https://conocetuslibros.sep.gob.mx/a', opc, falso([{ estado: 302, location: 'https://evil.example.com/x' }]))),
  error(() => descargarSeguro('https://conocetuslibros.sep.gob.mx/a', opc, falso([{ estado: 302, location: 'http://conocetuslibros.sep.gob.mx/x' }]))),
  error(() => descargarSeguro('https://conocetuslibros.sep.gob.mx/a', opc, falso([{ estado: 302, location: '/b' }, { estado: 302, location: '/c' }, { estado: 302, location: '/d' }, { estado: 302, location: '/e' }]))),
  error(() => descargarSeguro('https://usuario:clave@conocetuslibros.sep.gob.mx/a', opc, falso([{ estado: 200 }]))),
  error(() => descargarSeguro('https://conocetuslibros.sep.gob.mx:8443/a', opc, falso([{ estado: 200 }]))),
  error(() => descargarSeguro('https://conocetuslibros.sep.gob.mx/a', opc, falso([{ estado: 302, location: '/b' }, { estado: 200, tipo: 'text/html' }]))),
])
verificar(resultados[0] === 'host_no_permitido' && resultados[1] === 'protocolo' && resultados[2] === 'redireccion' && resultados[3] === 'url_invalida' && resultados[4] === 'url_invalida' && resultados[5] === 'sin_error',
  `9a. Redirecciones: otro host, http, exceso de saltos, credenciales y puerto rechazados; redirección interna permitida (${resultados.join(', ')})`)
const resolver = (ips: string[]) => (_h: string, cb: (e: NodeJS.ErrnoException | null, d: { address: string; family: number }[]) => void) => cb(null, ips.map((address) => ({ address, family: 4 })))
const consulta = (ips: string[]) => new Promise<string>((r) => lookupSeguro(resolver(ips) as never)('x.gob.mx', { all: true }, (e) => r(e ? (e.code ?? 'error') : 'ok')))
const ssrf = await Promise.all([consulta(['10.0.0.5']), consulta(['200.57.1.1', '127.0.0.1']), consulta(['192.0.0.9']), consulta(['192.0.66.161']), consulta(['169.254.169.254'])])
verificar(JSON.stringify(ssrf) === JSON.stringify(['ESSRF', 'ESSRF', 'ESSRF', 'ok', 'ESSRF']), `9b. SSRF: privada, mezcla pública+loopback, 192.0.0.0/24 y metadatos de nube bloqueados; 192.0.66.161 permitido (${ssrf.join(', ')})`)
// En secuencia (badssl reinicia conexiones simultáneas).
const tlsReal: string[] = []
for (const u of ['https://expired.badssl.com/', 'https://self-signed.badssl.com/']) {
  // Un reinicio de conexión del servidor de prueba no es un resultado TLS: se reintenta.
  let r = 'red'
  for (let intento = 0; intento < 3 && r === 'red'; intento++) r = await error(() => descargarSeguro(u, { hosts: new Set([new URL(u).hostname]), tiposPermitidos: /./, tiempoMs: 20000 }))
  tlsReal.push(r)
}
const fuenteDescarga = readFileSync('lib/vigilancia/descargaSegura.ts', 'utf8')
const tlsSep = await error(() => descargarSeguro('https://conocetuslibros.sep.gob.mx/storage/recursos/Recursos_FA_2026/YQGBsyYbcl-FA_N2_G2_Nuestros_Saberes.pdf', { hosts: new Set(['conocetuslibros.sep.gob.mx']), tiposPermitidos: /pdf/, maxBytes: 5e6, tiempoMs: 60000 }))
verificar(tlsReal.every((r) => r === 'tls') && tlsSep === 'sin_error' && !/rejectUnauthorized|checkServerIdentity|NODE_TLS_REJECT/.test(fuenteDescarga),
  `9c. TLS real: certificado vencido y autofirmado rechazados; la SEP (cadena completada) aceptada; nunca se desactiva la verificación ni la del nombre del servidor (${tlsReal.join(', ')} | sep=${tlsSep})`)

// 10. Política única de fuentes, clases de fuente y transparencia de la entrega
{
  const pol = await import('../lib/acervo/politicaFuentes')
  const { claseDeFuente } = await import('../lib/asistente/fuentesConfirmadas')
  const { conRespaldoDeDatos } = await import('../lib/acervo/anclas')
  const { leerCalidad, avisosDeCalidad } = await import('../lib/verificacion/avisosCalidad')
  const { advertenciaDeResiduales } = await import('../lib/verificacion/advertencia')
  const { marcadorCalidad, mensajeDeRespuesta } = await import('../lib/asistente/textoFinalChat')
  const dec = (o: Partial<Parameters<typeof pol.politicaDeRecuperacion>[0]>) => pol.politicaDeRecuperacion({ material: true, explicita: false, vigencia: false, normativa: false, nivel0: false, acervo: 'suficiente', ...o })
  verificar(pol.solicitaFuentesOficiales('Utiliza fuentes oficiales verificadas') && pol.solicitaFuentesOficiales('con referencias oficiales de la SEP') && !pol.solicitaFuentesOficiales('Usa estas fuentes que te comparto') && !pol.solicitaFuentesOficiales('Explica las fuentes de energía')
      && pol.requiereVigencia('con datos actuales del INEGI') && !pol.requiereVigencia('según el programa vigente'),
    '10a. Intención explícita determinista: pedir fuentes oficiales o verificadas sí; la palabra «fuentes» sola no; la vigencia solo con datos actuales o recientes (no «programa vigente»)')
  verificar(!dec({ explicita: true }).externa && dec({ explicita: true, acervo: 'insuficiente' }).externa && dec({ vigencia: true }).externa && !dec({ nivel0: true }).externa && dec({ material: false, nivel0: true }).externa
      && dec({ normativa: true, nivel0: true }).motivo === 'normativa' && !dec({}).externa && JSON.stringify(dec({ explicita: true, nivel0: true })) === JSON.stringify(dec({ explicita: true, nivel0: false })),
    '10b. Política: el acervo suficiente atiende primero; la consulta externa entra si el acervo no cubre lo pedido o se requieren datos actuales; en un material la marca de Nivel0 no cambia la decisión; una consulta no educativa conserva su intención; la normativa, su camino')
  const pieza = (o: { factual?: boolean; complementaria?: boolean }) => ({ clave: 'E1', extracto: '', complementaria: o.complementaria, fragmento: { autoridad: o.factual === false ? 'curricular' : 'factual' } })
  verificar(pol.suficienciaDelAcervo({ piezas: [pieza({})] } as never) === 'suficiente' && pol.suficienciaDelAcervo({ piezas: [pieza({ complementaria: true }), pieza({ factual: false })] } as never) === 'insuficiente' && pol.suficienciaDelAcervo(null) === 'insuficiente',
    '10c. Suficiencia: una pieza factual del grado; las complementarias de otro grado o las referencias curriculares solas no cubren el contenido')
  const frag = { identidad: 'edu:sep:nuestros-saberes-5', titulo: 'Nuestros saberes 5', institucion: 'SEP', url: 'https://conocetuslibros.sep.gob.mx/x.pdf', pagina: 12, ciclo: '2026-2027', autoridad: 'factual', encabezado: '', texto: '' }
  const validas = (complementaria: boolean, autoridad = 'factual') => new Map([['E1', { clave: 'E1', extracto: '', complementaria, fragmento: { ...frag, autoridad } }]]) as never
  const anclas = new Map([['E1', ['1:abc']]])
  const datosE1 = new Map([['E1', { anclas: ['1:abc'], reactivos: [5] }]])
  const [conDatos] = fuentesDeCitas(validas(false), '2026-2027', '2026-12-25T10:00:00.000Z', anclas, datosE1)
  const [lexica] = fuentesDeCitas(validas(false), '2026-2027', 'hoy', anclas)
  const [complementaria] = fuentesDeCitas(validas(true), '2026-2027', 'hoy', anclas, datosE1)
  const [curricular] = fuentesDeCitas(validas(false, 'curricular'), '2026-2027', 'hoy', new Map())
  verificar(conDatos.respaldo === 'datos' && claseDeFuente(conDatos) === 'el dato del reactivo 5 aparece en esta fuente' && !lexica.respaldo && claseDeFuente(lexica) === 'referencia consultada'
      && JSON.stringify(complementaria.anclas) === '[]' && !complementaria.respaldo && claseDeFuente(curricular) === 'referencia curricular'
      && leerFuenteConfirmada(JSON.parse(JSON.stringify(conDatos)))?.tipo === 'acervo' && (leerFuenteConfirmada(JSON.parse(JSON.stringify(conDatos))) as { respaldo?: string }).respaldo === 'datos',
    '10d. Clases de fuente: un dato localizado (por reactivo) solo con un dato demostrado y anclado; una coincidencia léxica es referencia consultada; la complementaria de otro grado nunca recibe anclas ni respaldo; programas y planes son referencia curricular; el respaldo se conserva al leer la fuente guardada')
  const notas = fuentesConEnlace([lexica, complementaria]).map((e) => e.grupo?.nota ?? '')
  verificar(notas[0].includes('referencia consultada') && !notas.some((n) => /verificad|respalda datos/.test(n)) && fuentesConEnlace([conDatos])[0].grupo?.nota?.includes('el dato del reactivo 5 aparece en esta fuente') === true && fuentesConEnlace([conDatos])[0].url === frag.url,
    '10e. La lista de fuentes muestra la clase de cada una con su enlace oficial clicable; ninguna coincidencia léxica se presenta como verificación')
  // Respaldo de datos demostrado frente a coincidencia léxica (mismo verificador).
  const MAT = '✏️ REACTIVOS\n\n1. ¿En qué año inició la Revolución Mexicana?\na) 1810\nb) 1910\nc) 1917\nRespuesta: b\nExplicación: La Revolución Mexicana inició en 1910 con el llamado de Madero a levantarse en armas.'
  const lineaE = MAT.split('\n').find((l) => l.startsWith('Explicación:'))!
  const ev = (respaldo: string) => evaluarEvidencias([{ clave: 'E1', fuente: 'x@1', procedencia: 'acervo', oracion: lineaE, respaldo }], MAT).evaluadas
  const conDato = ev('La Revolución Mexicana inició en 1910, cuando Madero llamó a levantarse en armas.')
  const MAT2 = '✏️ REACTIVOS\n\n1. ¿Qué buscaban los campesinos durante la Revolución Mexicana?\na) Tierras\nb) Fábricas\nRespuesta: a\nExplicación: Los campesinos buscaban recuperar las tierras de sus pueblos durante la Revolución Mexicana.'
  const lineaL = MAT2.split('\n').find((l) => l.startsWith('Explicación:'))!
  const sinDato = evaluarEvidencias([{ clave: 'E1', fuente: 'x@1', procedencia: 'acervo', oracion: lineaL, respaldo: 'Durante la Revolución Mexicana los campesinos de muchos pueblos reclamaron sus tierras.' }], MAT2).evaluadas
  verificar(conDato[0]?.valida && conDato[0].datos === true && conRespaldoDeDatos(conDato, 'clave').has('E1') && sinDato[0]?.valida && !sinDato[0].datos && !conRespaldoDeDatos(sinDato, 'clave').size,
    '10f. Evidencia que respalda una afirmación concreta: solo una cita aceptada cuyo dato aparece en la misma oración de la fuente; la coincidencia de vocabulario, aunque válida, no')
  // Ediciones: la referencia pertinente se conserva sin respaldo; la que ya no lo es, se retira.
  const anterior = MAT, nuevo = MAT.replace('1. ¿En qué año', '1. ¿En qué año exactamente')
  const ref = { ...complementaria }
  const pert = heredarFuentes([ref as never], anterior, nuevo, null, false, new Set([`${frag.identidad}@${frag.pagina}`]))
  const noPert = heredarFuentes([ref as never], anterior, nuevo, null, false, new Set())
  const perdida = heredarFuentes([{ ...conDatos, anclas: ['1:no-existe'] } as never], anterior, nuevo, null, false, new Set([`${frag.identidad}@${frag.pagina}`]))
  verificar(pert.heredadas.length === 1 && JSON.stringify(pert.heredadas[0].anclas) === '[]' && !(pert.heredadas[0] as { respaldo?: string }).respaldo && !noPert.heredadas.length
      && perdida.heredadas.length === 1 && JSON.stringify(perdida.heredadas[0].anclas) === '[]' && !(perdida.heredadas[0] as { respaldo?: string }).respaldo,
    '10g. Edición: una referencia (complementaria o consultada) sigue mientras la recuperación del turno la vuelva a encontrar pertinente, sin anclas ni respaldo atribuido; sin pertinencia se retira; un respaldo cuyas anclas no sobreviven nunca se conserva')
  // Transparencia: estado de la entrega distinto de los defectos.
  verificar(leerCalidad({ revision: 'no_realizada' })?.revision === 'no_realizada' && leerCalidad({ revision: 'parcial' }) === null && leerCalidad({ revision: 'no_realizada', cobertura: 50 }) === null && leerCalidad({}) === null
      && avisosDeCalidad({ revision: 'no_realizada' })[0].includes('no significa que tenga errores') && !avisosDeCalidad({ revision: 'no_realizada', fuentes: 'solo_referencias' }).some((t) => /\d|%|timeout|revisadas/i.test(t)),
    '10h. Estado de calidad cerrado (revisión no realizada; fuentes sin respaldo o solo de consulta): sin porcentajes, contadores ni términos técnicos; la revisión no realizada nunca se presenta como error')
  const conMarca = mensajeDeRespuesta(`📝 EXAMEN\n\n1. ¿Cuánto es 1 + 1?\na) 2\nb) 3${marcadorCalidad({ fuentes: 'sin_respaldo' })}`)
  verificar(conMarca?.calidad?.fuentes === 'sin_respaldo' && !conMarca.texto.includes('CALIDAD') && /\.\.\.\(f\.contenido \?\? \{\}\)/.test(readFileSync('lib/asistente/persistencia.ts', 'utf8')) && /calidadRecuperada/.test(readFileSync('lib/asistente/AsistenteService.ts', 'utf8')),
    '10i. Recuperación: el estado viaja en el marcador del turno (texto crudo) y en mensajes_chat.contenido.calidad; al recargar, la fila completa vuelve al mensaje y un turno duradero recuperado lo conserva')
  const soloDuda = advertenciaDeResiduales([{ reactivo: 5, defecto: 'afirmacion_dudosa' }])!
  const mixta = advertenciaDeResiduales([{ reactivo: 5, defecto: 'afirmacion_dudosa' }, { reactivo: 2, defecto: 'opciones_equivalentes' }])!
  verificar(!soloDuda.includes('Revisa antes de usar') && soloDuda.includes('Conviene verificar una afirmación del reactivo 5') && mixta.startsWith('Revisa antes de usar: el reactivo 2 tiene opciones con el mismo valor') && mixta.includes('Conviene verificar una afirmación del reactivo 5'),
    '10j. Incertidumbre relevante separada de los defectos confirmados: «Conviene verificar…» nunca bajo «Revisa antes de usar»')
  const panel = readFileSync('components/Asistente/AsistentePanel.tsx', 'utf8')
  verificar(/avisosDeCalidad\(m\.calidad\)/.test(panel) && /advertenciaDeResiduales\(m\.residuales\)/.test(panel),
    '10k. El aviso de calidad se presenta en el mismo lugar que la advertencia existente (sin paneles, botones ni flujos nuevos)')
}

// ============================================================
// 16. Lectura única del grado escolar (ordinales, dictado por voz)
// ============================================================
{
  const g3 = { nivel: 'primaria' as const, grado: 3, fase: 4 }
  const destino = (m: string, grupo: { nivel: 'preescolar' | 'primaria' | 'secundaria' | null; grado: number | null; fase: number | null } = g3) => contextoDeDestino({ mensaje: m, documentoEditado: null, grupo })
  const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const formas = (g: number) => [`${g}.º`, `${g}.°`, `${g} º`, `${g}º`, `${g}°`, `${g}.o`, `${g}o`]
  const palabras = ['primero', 'segundo', 'tercero', 'cuarto', 'quinto', 'sexto']
  const fasePrimaria = (g: number) => (g <= 2 ? 3 : g <= 4 ? 4 : 5)
  verificar([1, 2, 3, 4, 5, 6].every((g) => formas(g).every((f) => igual(contextoExplicito(`Examen para ${f} de primaria`), { nivel: 'primaria', grado: g, fase: fasePrimaria(g) }) && faseExplicita(`para ${f} grado de primaria`) === fasePrimaria(g)))
    && [1, 2, 3, 4, 5, 6].every((g) => igual(contextoExplicito(`para ${palabras[g - 1]} de primaria`), { nivel: 'primaria', grado: g, fase: fasePrimaria(g) })),
    '16a. Primaria 1.º a 6.º en todas las escrituras («5.º», «5.°», «5 º», «5º», «5°», «5.o», «5o», «quinto»): nivel, grado y fase iguales en los tres lectores')
  verificar([1, 2, 3].every((g) => formas(g).every((f) => igual(contextoExplicito(`para ${f} de secundaria`), { nivel: 'secundaria', grado: g, fase: 6 }) && igual(contextoExplicito(`para ${f} de preescolar`), { nivel: 'preescolar', grado: g, fase: 2 }) && igual(contextoExplicito(`${f} de kinder`), { nivel: 'preescolar', grado: g, fase: 2 })))
    && [1, 2, 3].every((g) => igual(contextoExplicito(`${palabras[g - 1]} de secundaria`), { nivel: 'secundaria', grado: g, fase: 6 }) && igual(contextoExplicito(`${palabras[g - 1]} de preescolar`), { nivel: 'preescolar', grado: g, fase: 2 }))
    && igual(contextoExplicito('1.er grado de secundaria'), { nivel: 'secundaria', grado: 1, fase: 6 }) && igual(contextoExplicito('4.º de secundaria'), { nivel: 'secundaria', grado: null, fase: 6 }),
    '16b. Secundaria y preescolar 1.º a 3.º (cifra con cualquier marca, ordinal en letra, «1.er», «kinder»); un grado que no existe en el nivel no se adivina')
  verificar(['para 5.º grado', 'para 5.°', 'de 5.to', 'para 5to', 'quinto grado', 'quinto año', 'grado 5', 'Grado: 5', 'para quinto', 'para 5 grado'].every((m) => gradoExplicito(m) === 5) && gradoExplicito('para 1.er grado') === 1 && gradoExplicito('del 1ro') === 1 && gradoExplicito('2do grado') === 2,
    '16c. Grado sin nivel en escrituras de teclado y de dictado por voz')
  verificar(['1ro de septiembre', 'el 5 de mayo', 'el 22 de diciembre', 'el 2do reactivo', 'la 3.ª pregunta', 'del 2.º parcial', 'el 1er bimestre', 'a 5 °C', '2.5° de inclinación', 'un ángulo de 5 grados', '3/4 de pastel', 'un quinto de pastel', 'resta un cuarto de litro', 'quita la pregunta 5.', 'Hazme 6 ejercicios', '6 o 7 ejercicios', 'quedó en 1° lugar', 'el 4to lugar', 'divide 2.5 entre 5'].every((m) => gradoExplicito(m) === null && contextoExplicito(m).nivel === null),
    '16d. Sin falsos positivos: fechas, numeración de reactivos y periodos, temperaturas, decimales, ángulos, fracciones, cantidades y lugares')
  const t = 'Hazme un examen de 5 preguntas de opción múltiple sobre la fotosíntesis para 5.º grado, con fuentes oficiales.'
  const ctx = destino(t)
  const ns3 = fr2('edu:sep:nuestros-saberes-3', ['primaria'], [3], [4], 'La fotosíntesis ocurre en las hojas de las plantas.', 30)
  const ns5 = fr2('edu:sep:nuestros-saberes-5', ['primaria'], [5], [5], 'Las plantas hacen fotosíntesis con energía luminosa.', 9)
  const terminosT = ['fotosintesis', 'plantas']
  verificar(igual(ctx, { nivel: 'primaria', grado: 5, fase: 5, origen: 'explicito' }) && !esPropio(ns3, ctx) && esPropio(ns5, ctx)
    && priorizarPorNivel([ns3, ns5], ['fotosintesis'], ctx, 4)[0].identidad === 'edu:sep:nuestros-saberes-5'
    && priorizarPorNivel([ns3], terminosT, ctx, 4).length === 1 && !esPropio(priorizarPorNivel([ns3], terminosT, ctx, 4)[0], ctx),
    '16e. Caso real (grupo de 3.º, «para 5.º grado»): destino 5.º/fase 5 explícito; Nuestros saberes 3 deja de ser propio (complementaria) y uno de 5.º va primero')
  verificar(igual(destino('Hazme un examen sobre la fotosíntesis'), { ...g3, origen: 'grupo' }) && destino('examen para 2.º', { nivel: 'secundaria', grado: 1, fase: 6 }).grado === 2 && destino('examen para 6.º', { nivel: 'secundaria', grado: 1, fase: 6 }).origen === 'grupo' && destino('examen para 5.º', { nivel: null, grado: null, fase: null }).nivel === 'primaria',
    '16f. Prioridad intacta: sin grado manda el grupo activo; el grado sin nivel toma el del grupo solo si existe en él')
  // Grupo explícito: la misma lectura del grado, más la letra pegada a él.
  const conLetra: [string, string][] = [['examen para 5.º B', 'B'], ['para quinto A', 'A'], ['de 5°A', 'A'], ['5° grado grupo c', 'C'], ['para 5° de primaria B', 'B'], ['Quinto grado grupo B', 'B'], ['para sexto grado D', 'D']]
  const sinLetra = ['Hazme un examen para 5.º grado', 'para 5.º a partir de la lectura', 'para 5.º grado, A ver qué tal', 'examen de 5 preguntas A y B', 'Hazme un examen B sobre la fotosíntesis', 'para el grupo B']
  verificar(conLetra.every(([m, l]) => grupoExplicito(m) === l) && sinLetra.every((m) => grupoExplicito(m) === null),
    '16g. Grupo explícito junto al grado («5.º B», «quinto A», «grupo C»); sin falsos positivos con la preposición «a», sin grado o con otra letra suelta')
  verificar(igual(destino('examen de fotosíntesis para 5.º B'), { nivel: 'primaria', grado: 5, fase: 5, origen: 'explicito', grupo: 'B' }) && igual(destino(t), { nivel: 'primaria', grado: 5, fase: 5, origen: 'explicito' }) && !('grupo' in destino('Hazme un examen sobre la fotosíntesis')),
    '16h. El contexto canónico lleva el grupo solo cuando el docente lo indica con el grado')
}

// ============================================================
// 17. Granularidad del respaldo: datos localizados por reactivo (ronda 30)
// ============================================================
{
  const { agruparClavesDelExamen } = await import('../lib/chat/referenteDocumento')
  const R30 = agruparClavesDelExamen(readFileSync('scripts/fixtures/estructura/r30-t1-examen-fotosintesis-5.txt', 'utf8'))!
  const P122 = 'Producción de oxígeno Forma parte del ciclo del oxígeno. Es un subproducto de la fotosíntesis. Se produce oxígeno a partir de la unión (y reacción) del dióxido carbono, CO2 (producto de la respiración), y agua, H2O, en presencia de la energía solar. Por esta reacción, se produce glucosa, C6H12O6 (azúcar de alta energía) y el oxígeno gas, O2, que va a la atmósfera. Las algas microscópicas unicelulares y las multicelulares son grandes productoras de oxígeno. En conjunto, producen alrededor de 70% del oxígeno del planeta; el resto es producido por las plantas terrestres superiores.'
  const citas = ['Respuesta correcta: b) Dióxido de carbono y agua', 'Respuesta correcta: c) Energía solar', 'Respuesta correcta: d) Glucosa', 'Respuesta correcta: c) Las algas microscópicas unicelulares y multicelulares']
  const { evaluadas, anclasPorClave } = evaluarEvidencias(citas.map((oracion) => ({ clave: 'E1', fuente: 'edu:sep:nuestros-saberes-5@122', procedencia: 'acervo' as const, oracion, respaldo: P122 })), R30)
  const datos = datosLocalizados(evaluadas, 'clave')
  const frag = { identidad: 'edu:sep:nuestros-saberes-5', titulo: 'Nuestros saberes 5', institucion: 'SEP', url: 'https://conocetuslibros.sep.gob.mx/x.pdf#page=122', pagina: 122, ciclo: '2023-2024', autoridad: 'factual', encabezado: '', texto: P122 }
  const [f] = fuentesDeCitas(new Map([['E1', { clave: 'E1', extracto: '', fragmento: frag }]]) as never, '2026-2027', '2026-12-26T16:17:48.000Z', anclasPorClave, datos)
  const nota = fuentesConEnlace([f])[0]?.grupo?.nota ?? ''
  verificar(!!f && (f.anclas?.length ?? 0) >= 2 && JSON.stringify(f.datosEn) === '[5]' && f.anclasConDato?.length === 1 && f.anclas!.includes(f.anclasConDato[0]) && claseDeFuente17(f) === 'el dato del reactivo 5 aparece en esta fuente'
      && nota.includes('el dato del reactivo 5 aparece en esta fuente') && !/respalda|verificad|valid|correct/i.test(nota),
    '17a. Ronda 30: varias anclas en la misma fuente, solo el reactivo 5 tiene un dato localizado (70 %): la fuente dice «El dato del reactivo 5 aparece en esta fuente»; las demás anclas no se elevan y nada se presenta como verificación ni validación')
  const leida = leerFuenteConfirmada(JSON.parse(JSON.stringify(f))) as typeof f
  const historica = leerFuenteConfirmada(JSON.parse(JSON.stringify({ ...f, anclasConDato: undefined, datosEn: undefined }))) as typeof f
  const sinDato = leerFuenteConfirmada(JSON.parse(JSON.stringify({ ...f, respaldo: undefined, anclasConDato: undefined, datosEn: undefined }))) as typeof f
  verificar(JSON.stringify(leida.datosEn) === '[5]' && JSON.stringify(leida.anclasConDato) === JSON.stringify(f.anclasConDato) && claseDeFuente17(historica) === 'un dato concreto del contenido aparece en esta fuente' && claseDeFuente17(sinDato) === 'referencia consultada'
      && claseDeFuente17({ ...f, datosEn: [2, 5] }) === 'los datos de los reactivos 2 y 5 aparecen en esta fuente' && !(leerFuenteConfirmada({ ...JSON.parse(JSON.stringify(f)), datosEn: [0, 'x', 5] }) as typeof f).datosEn!.includes(0),
    '17b. Persistencia y compatibilidad: el dato localizado se conserva al leer la fuente guardada; una fuente histórica con respaldo sin ubicar dice «un dato concreto del contenido…» (sin reactivo); sin dato es referencia consultada; valores inválidos se descartan')
  // Herencia: una edición que inserta un reactivo antes renumera el dato (sigue el ancla, no el número).
  const nuevoR = R30.replace('✏️ REACTIVOS\n\n', '✏️ REACTIVOS\n\n1. ¿Qué gas toman las plantas del aire para la fotosíntesis?\n\na) Oxígeno\nb) Dióxido de carbono\nc) Nitrógeno\n\n').replace('🔑 CLAVE DE RESPUESTAS (PARA EL DOCENTE)\n', '🔑 CLAVE DE RESPUESTAS (PARA EL DOCENTE)\n1. Respuesta correcta: b) Dióxido de carbono\n\n')
  const renum = (t: string) => { let n = 0; let k = 0; let enClave = false; return t.split('\n').map((l) => { if (l.startsWith('🔑')) enClave = true; return /^\d+\. /.test(l) ? l.replace(/^\d+/, String(enClave ? ++k : ++n)) : l }).join('\n') }
  const editado = renum(nuevoR)
  const { heredadas } = heredarFuentes([f] as never, R30, editado, null, false)
  const h = heredadas[0] as typeof f
  const conCorte = combinarFuentes([{ ...f, anclas: [...(f.anclas ?? [])] }] as never, [{ ...f, anclasConDato: undefined, datosEn: undefined }] as never).fuentes[0] as typeof f
  verificar(!!h && JSON.stringify(h.datosEn) === '[6]' && h.anclasConDato?.length === 1 && claseDeFuente17(h) === 'el dato del reactivo 6 aparece en esta fuente' && claseDeFuente17(conCorte) === 'un dato concreto del contenido aparece en esta fuente',
    '17c. Ediciones: la fuente heredada conserva el dato con su ancla y lo renumera (el reactivo 5 pasa a ser el 6); al fusionarse con una versión histórica sin ubicación, el dato deja de atribuirse a un reactivo')
}

// ============================================================
// 18. Precisión de evidencia: examen real de la Independencia (24-dic, 23:28 UTC)
//     RECONSTRUIDO (scripts/fixtures/acervo/r51-independencia-reconstruido.json):
//     no conserva las marcas [E#] originales del modelo; la relación cita-clave
//     de cada prueba es una hipótesis explícita.
// ============================================================
{
  const R = JSON.parse(readFileSync('scripts/fixtures/acervo/r51-independencia-reconstruido.json', 'utf8')) as { terminos: string[]; piezas: Record<string, string>; explicaciones: { reactivo: number; explicacion: string }[]; factual: PiezaEvidencia['fragmento'][]; curricular: PiezaEvidencia['fragmento'][]; texto_entregado: string }
  const fragDe = (k: string) => R.factual.find((f) => `${f.identidad}@${f.pagina}` === R.piezas[k])!
  const P = (k: string): PiezaEvidencia => ({ clave: k, extracto: '', fragmento: fragDe(k) })
  const exp = (n: number) => R.explicaciones.find((e) => e.reactivo === n)!.explicacion
  const una = (k: string, n: number, piezas = [P(k)]) => validarCitas([{ clave: k, oracion: exp(n) }], piezas).porCita[0]
  const r1 = una('E2', 1), r9 = una('E2', 9)
  verificar(r1.valida && r1.alcance === 'proposicion', '18a. R1 (24 de febrero de 1821, Iturbide, Plan de Iguala) con E2 (Nuestros saberes 5.º p. 220): respaldo de la proposición')
  verificar(r9.valida && r9.alcance === 'datos' && !una('E2', 9, [{ ...P('E2'), fragmento: { ...fragDe('E2'), texto: fragDe('E2').texto.replace('de ese año', 'de 1822') } }]).valida,
    '18b. R9 con E2: la fecha de consumación («27 de septiembre de ese año» + 1821 de la oración anterior) se respalda SOLO como dato (alcance «datos»: la llegada del Ejército Trigarante no queda respaldada); con otro año, rechazo')
  const r3 = una('E1', 3), r6 = una('E3', 6), r1e4 = una('E4', 1)
  verificar(!r3.valida && !r6.valida && !r1e4.valida && /dato sin respaldo/.test(r1e4.motivo ?? ''),
    '18c. Rechazos correctos: las Tres Garantías con E1 (Porfiriato), la bandera Trigarante con E3 (símbolos patrios actuales) y el 24 de febrero con E4 (p. 217, sin ese dato)')
  verificar(validarCitas([{ clave: 'E8', oracion: exp(1) }], [P('E1'), P('E2'), P('E3'), P('E4')]).porCita[0].motivo === 'clave inexistente', '18d. Clave inexistente (E8): rechazo')
  const ambigua = (previa: string) => validarCitas([{ clave: 'E1', oracion: 'El acta de independencia se firmó el 28 de septiembre de 1821.' }], [{ clave: 'E1', extracto: '', fragmento: { ...fragDe('E2'), texto: `${previa} El acta de independencia se firmó el 28 de septiembre de ese año.` } }]).porCita[0]
  verificar(ambigua('La guerra inició en 1810 y terminó en 1821.').valida === false && ambigua('La guerra terminó tras once años de lucha.').valida === false && ambigua('La guerra terminó en 1821.').valida === true,
    '18e. Referencia temporal: «ese año» solo se resuelve con el ÚNICO año de la oración inmediatamente anterior; con dos años o ninguno, rechazo')
  // Independencia por cita: E2 respalda R1 y no R4; R1 conserva su respaldo y su ancla, R4 no se ancla.
  const ev = (k: string, n: number) => ({ clave: k, fuente: R.piezas[k], procedencia: 'acervo' as const, oracion: exp(n), respaldo: `${fragDe(k).encabezado} ${fragDe(k).texto}` })
  const ind = evaluarEvidencias([ev('E2', 1), ev('E2', 4)], R.texto_entregado)
  verificar(ind.evaluadas[0].valida && !!ind.evaluadas[0].ancla && ind.evaluadas[0].datos === true && !ind.evaluadas[1].valida && !ind.evaluadas[1].ancla && ind.anclasPorClave.get('E2')?.length === 1,
    '18f. Cada relación afirmación-evidencia vale por sí misma: la cita válida de E2 (R1) conserva respaldo y ancla aunque otra cita de E2 (R4) falle; la fallida no se ancla ni se respalda')
  const resumen = resumenDeEvidencias(ind.evaluadas)
  verificar(/precision_citas=1\/2/.test(resumen) && /alcance=proposicion:1/.test(resumen) && /cobertura_factual_minima=1/.test(resumen),
    `18g. Métricas separadas: precisión de citas, alcance de lo aceptado y cobertura factual MÍNIMA (cota inferior, nunca «comprobada») («${resumen.slice(resumen.indexOf('precision'))}»)`)
  // Pertinencia de la recuperación (los 16 fragmentos reales de buscar_acervo).
  const distintivos = terminosDistintivos([...R.factual, ...R.curricular], R.terminos)
  const sb = { rpc: async (_: string, a: { p_autoridad: string }) => ({ data: a.p_autoridad === 'factual' ? R.factual : R.curricular, error: null }) } as never
  const e = await prepararEvidenciaAcervo(sb, 'Hazme un examen de historia sobre la Independencia de México: Plan de Iguala, las Tres Garantías y la consumación', { faseGrupo: 4, curricular: true })
  const factuales = e?.piezas.filter((p) => p.clave.startsWith('E')).map((p) => `${p.fragmento.identidad}@${p.fragmento.pagina}`) ?? []
  verificar(distintivos.join(',') === 'plan,iguala,tres,garantias,consumacion' && factuales.sort().join(',') === 'edu:sep:nuestros-saberes-5@217,edu:sep:nuestros-saberes-5@220' && e?.pertinencia?.requeridos === 2 && (e?.pertinencia?.genericos ?? 0) > 0,
    `18h. Pertinencia: «historia», «México» e «independencia» no distinguen el tema; solo las páginas del Plan de Iguala (NS5 pp. 217 y 220) entran como evidencia factual; el Porfiriato (NS6 p. 200) y los símbolos patrios (NS2 p. 152) quedan fuera («${factuales.join(' ')}»)`)
  const bloqueTexto = e ? bloqueEvidenciaAcervo(e) : ''
  verificar(bloqueTexto.includes('una afirmación SIN clave es correcta') && bloqueTexto.includes('No cites para cubrir cada renglón') && bloqueTexto.includes('si citas, escribe la clave'),
    '18i. Instrucción contra la sobrecitación: citar solo donde el extracto respalda; una afirmación sin clave es correcta')
}

// ============================================================
// 19. Suficiencia por subtema, alcance de la evidencia y notas agrupadas
//     (prueba real del 28-dic, 16:20 UTC: scripts/fixtures/acervo/r53-consumacion-quinto.json;
//     sin las marcas originales del modelo)
// ============================================================
{
  const pol = await import('../lib/acervo/politicaFuentes')
  const R = JSON.parse(readFileSync('scripts/fixtures/acervo/r53-consumacion-quinto.json', 'utf8')) as { mensaje: string; factual: PiezaEvidencia['fragmento'][]; curricular: PiezaEvidencia['fragmento'][]; fuentes: never[]; texto_entregado: string }
  const destino = { contextoFijo: { nivel: 'primaria' as const, grado: 5, fase: 5 }, faseGrupo: 3, curricular: true }
  const con = (factual: PiezaEvidencia['fragmento'][]) => ({ rpc: async (_: string, a: { p_autoridad: string }) => ({ data: a.p_autoridad === 'factual' ? factual : R.curricular, error: null }) }) as never
  const real = await prepararEvidenciaAcervo(con(R.factual), R.mensaje, destino as never)
  const dec = (acervo: ReturnType<typeof pol.suficienciaDelAcervo>, explicita = true) => pol.politicaDeRecuperacion({ material: true, explicita, vigencia: false, normativa: false, nivel0: true, acervo })
  verificar(pol.suficienciaDelAcervo(real) === 'parcial' && JSON.stringify(real?.pertinencia?.faltantes) === '["tres","garantias","trigarante"]' && dec('parcial').externa && dec('parcial').motivo === 'acervo_parcial',
    '19a. Cobertura parcial (caso real): las páginas del Plan de Iguala no cubren las Tres Garantías ni el Ejército Trigarante; con fuentes oficiales pedidas, la consulta oficial complementa (acervo_parcial)')
  const instruccion = pol.instruccionComplementoOficial(real?.pertinencia?.faltantes ?? [])
  verificar(/SOLO para lo que el acervo no cubre \(«tres», «garantias», «trigarante»\)/.test(instruccion) && /consérvala y cita sus claves/.test(instruccion) && /una sola búsqueda/.test(instruccion) && pol.instruccionComplementoOficial([]) === '',
    '19b. Complementación oficial dirigida: solo los subtemas que faltan, conservando la evidencia del acervo, en la búsqueda existente (una por turno); sin faltantes, ninguna instrucción')
  // Cobertura completa: el mismo examen sin los subtemas que el acervo no tiene.
  const completo = await prepararEvidenciaAcervo(con(R.factual), 'Hazme un examen de 10 preguntas para quinto grado sobre el Plan de Iguala, Agustín de Iturbide y Vicente Guerrero. Utiliza fuentes oficiales.', destino as never)
  verificar(pol.suficienciaDelAcervo(completo) === 'suficiente' && !dec('suficiente').externa && dec('suficiente').motivo === 'acervo_suficiente',
    `19c. Cobertura completa: los subtemas pedidos están en las piezas propias; sin búsqueda externa innecesaria (faltantes=${JSON.stringify(completo?.pertinencia?.faltantes)})`)
  const energia = terminosDeConsulta('Elabora un examen sobre las fuentes de energía. Utiliza fuentes oficiales.')
  verificar(energia.includes('fuentes') && energia.includes('energia') && !energia.includes('oficiales') && !terminosDeConsulta('Hazme una guía del Plan de Iguala. Utiliza fuentes oficiales.').includes('fuentes'),
    '19c2. La petición de procedencia («Utiliza fuentes oficiales.») no es un subtema; «fuentes de energía» sí lo es')
  // Coincidencias solo genéricas: sin piezas con términos distintivos, no hay cobertura.
  const genericos = R.factual.filter((f) => !/iguala|garant|trigarante/i.test(`${f.encabezado} ${f.texto}`))
  const sinTema = await prepararEvidenciaAcervo(con(genericos), R.mensaje, destino as never)
  verificar(pol.suficienciaDelAcervo(sinTema) !== 'suficiente' && dec(pol.suficienciaDelAcervo(sinTema)).externa,
    `19d. Coincidencias genéricas («independencia», «México») sin los subtemas: el acervo no se da por suficiente; con fuentes pedidas, consulta oficial (${pol.suficienciaDelAcervo(sinTema)})`)
  verificar(!dec('parcial', false).externa && !dec('insuficiente', false).externa && dec('parcial', false).motivo === 'sin_solicitud',
    '19e. Sin petición de fuentes oficiales, un material no abre la consulta externa por cobertura parcial (sin búsquedas ni costos indiscriminados)')
  // Alcance: el antecedente temporal localiza el dato; nunca eleva la proposición.
  const p220 = R.factual.find((f) => f.pagina === 220)!
  const pieza220: PiezaEvidencia = { clave: 'E2', extracto: '', fragmento: p220 }
  const explicacion = (n: number) => R.texto_entregado.slice(R.texto_entregado.indexOf('CLAVE DE RESPUESTAS')).match(new RegExp(`^${n}\\. Respuesta correcta:[^\\n]*\\n([^\\n]+)`, 'm'))![1]
  const alc = (n: number) => validarCitas([{ clave: 'E2', oracion: explicacion(n) }], [pieza220]).porCita[0]
  const mezcla = validarCitas([{ clave: 'E2', oracion: `${explicacion(1)} ${explicacion(6)}` }], [pieza220]).porCita[0]
  verificar(alc(6).valida && alc(6).alcance === 'datos' && alc(1).alcance === 'proposicion' && alc(8).alcance === 'proposicion' && mezcla.valida && mezcla.alcance === 'parcial',
    '19f. Alcance: R6 («27 de septiembre de 1821, cuando el Ejército Trigarante entró…») solo como DATO (la entrada del Trigarante no se respalda); R1 y R8 como proposición; una unidad con ambas, respaldo PARCIAL')
  // Notas al agrupar páginas del mismo documento y edición (caso real: p. 217 → R7; p. 220 → R1, R6, R8, R9, R10).
  const filas = filasDeEnlaces(fuentesConEnlace(R.fuentes))
  const grupo = filas.find((f) => f.tipo === 'grupo') as { nota?: string; enlaces: { etiqueta?: string; url: string }[] } | undefined
  verificar(!!grupo && grupo.enlaces.map((e) => e.etiqueta).join(',') === 'p. 217,p. 220' && grupo.enlaces.every((e) => /#page=\d+$/.test(e.url))
      && /^edición del ciclo 2023-2024 \(anterior al ciclo vigente 2026-2027\) · p\. 217: el dato del reactivo 7 aparece en esta fuente; p\. 220: los datos de los reactivos 1, 6, 8, 9 y 10 aparecen en esta fuente$/.test(grupo.nota ?? ''),
    `19g. Fuentes agrupadas: una sola edición, un enlace directo por página y la nota de CADA página (ninguna se descarta) («${grupo?.nota}»)`)
}

// ============================================================
// 20. Calidad conceptual transversal: extractos compartidos, prioridad por riesgo,
//     solicitud real al revisor, telemetría y títulos de fuentes
//     (pruebas reales del 28-dic: r53 y r54; sin las marcas originales del modelo)
// ============================================================
{
  const { seleccionConceptual, lineaSeleccionConceptual } = await import('../lib/verificacion/seleccionConceptual')
  const { incidenciasSemanticas, conSeleccionConceptual, revisionSemanticaLocalizada } = await import('../lib/chat/edicionParcial')
  const { esCuerpoTruncado, nombreDeArchivo, seleccionarFuentesExternas } = await import('../lib/asistente/fuentesExternas')
  const perfil = { tipos: ['factual', 'conceptual', 'evaluacion_con_claves'], riesgo: 'alto' } as never
  // Prueba 1 (r53): citas reconstruidas desde los datos localizados guardados.
  const R1 = JSON.parse(readFileSync('scripts/fixtures/acervo/r53-consumacion-quinto.json', 'utf8')) as { factual: PiezaEvidencia['fragmento'][]; texto_entregado: string }
  const T1 = R1.texto_entregado
  const p217 = R1.factual.find((f) => f.pagina === 217)!, p220 = R1.factual.find((f) => f.pagina === 220)!
  const lineaDe = (t: string, n: number) => t.slice(t.indexOf('CLAVE DE RESPUESTAS')).match(new RegExp(`^${n}\\. Respuesta correcta:[^\\n]*\\n([^\\n]+)`, 'm'))![1]
  const ev = (t: string, f: PiezaEvidencia['fragmento'], k: string, n: number) => ({ clave: k, fuente: `${f.identidad}@${f.pagina}`, procedencia: 'acervo' as const, oracion: lineaDe(t, n), respaldo: `${f.encabezado} ${f.texto}` })
  const ev1 = evaluarEvidencias([ev(T1, p220, 'E2', 1), ev(T1, p217, 'E1', 2), ev(T1, p220, 'E2', 6), ev(T1, p217, 'E1', 7), ev(T1, p220, 'E2', 8), ev(T1, p220, 'E2', 9), ev(T1, p220, 'E2', 10)], T1).evaluadas
  const piezas1 = [p217, p220].map((f, i) => ({ clave: `E${i + 1}`, extracto: '', fragmento: f })) as never
  const s1 = seleccionConceptual(T1, { perfil, evaluadas: ev1, piezas: piezas1 })
  verificar(s1.seleccionadas.length > 2 && s1.tokens <= s1.presupuesto && s1.evidencias.length <= 2 && s1.reutilizadas > 0 && s1.referencias >= s1.seleccionadas.length,
    `20a. Extractos compartidos (prueba 1): más unidades revisadas con el mismo presupuesto (antes 2: R7 y R8; ahora ${s1.seleccionadas.map((u) => u.id).join(', ')}; ${s1.tokens}/${s1.presupuesto} tokens), un extracto por fuente y referencias reutilizadas`)
  const asociado = s1.seleccionadas.every((u) => u.evidencias.every((id) => { const e = s1.evidencias.find((x) => x.id === id); return !!e && !!u.estadosEvidencia[id] && e.extracto.length > 0 }))
  verificar(asociado && new Set(s1.evidencias.map((e) => e.fuente)).size === s1.evidencias.length,
    '20b. Asociación inequívoca: cada unidad referencia evidencias existentes, con SU estado para esa afirmación; una fuente, un extracto')
  // La solicitud REAL al revisor (cliente simulado, sin IA): cada extracto una vez, referencias por id.
  let enviado = ''
  const cliente = { messages: { create: async (p: { messages: { content: string }[] }) => { enviado = p.messages[0].content; const ns = [...enviado.matchAll(/### Reactivo (\d+)\n/g)].map((m) => Number(m[1])); return { content: [{ type: 'text', text: JSON.stringify({ reactivos: ns.map((n) => ({ numero: n, veredicto: 'legitimo', dimension: 'conceptual', motivo: 'sin_defecto', problema: '', resolucion: '', impacto: 'bajo', confianza: 'alta', zonas: [] })) }) }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 } } } } }
  const rv = await revisionSemanticaLocalizada(cliente as never, T1, { seleccion: s1, modo: 'operativo' } as never)
  const veces = (x: string) => enviado.split(x).length - 1
  const extractos = s1.evidencias.filter((e) => enviado.includes(`[${e.id}]`))
  verificar(rv.estado === 'revisada' && extractos.length > 0 && extractos.every((e) => veces(`\n[${e.id}] (`) === 1 && veces(e.extracto) === 1) && veces('· Evidencia [') >= extractos.length,
    '20c. Solicitud al revisor: cada extracto se envía UNA vez y cada reactivo lo cita por su id con su estado (misma llamada Haiku)')
  // Prueba 2 (r54): R7 y R8 citados HIPOTÉTICAMENTE a la p. 220 (sin sus datos) → rechazo por dato.
  const R2 = JSON.parse(readFileSync('scripts/fixtures/acervo/r54-consumacion-complemento.json', 'utf8')) as { texto_entregado: string; fuentes: never[] }
  const T2 = R2.texto_entregado
  const ev2 = evaluarEvidencias([ev(T2, p220, 'E2', 1), ev(T2, p220, 'E2', 9), ev(T2, p220, 'E2', 7), ev(T2, p220, 'E2', 8)], T2).evaluadas
  const s2 = seleccionConceptual(T2, { perfil, evaluadas: ev2, piezas: [{ clave: 'E2', extracto: '', fragmento: p220 }] as never })
  const r = (n: number) => s2.unidades.find((u) => u.reactivo === n)!
  verificar(ev2[2].valida === false && /dato sin respaldo/.test(ev2[2].motivo ?? '') && r(7).razones.includes('dato_sin_respaldo') && r(8).razones.includes('dato_sin_respaldo') && s2.seleccionadas.some((u) => u.reactivo === 7) && s2.seleccionadas.some((u) => u.reactivo === 8),
    `20d. Prioridad por riesgo (prueba 2): las fechas que el verificador rechazó (R7 «24 de agosto», R8 «30 de julio») se priorizan y se revisan (${s2.seleccionadas.map((u) => u.id).join(', ')})`)
  // Sin evidencia evaluada, la ausencia de cita no es señal de dato sin respaldo ni un defecto.
  const s0 = seleccionConceptual(T2, { perfil })
  const ops = conSeleccionConceptual(incidenciasSemanticas(T2, null, { precision: false }), s0)
  verificar(!s0.unidades.some((u) => u.razones.includes('dato_sin_respaldo')) && ops.every((x) => !x.defectos.length) && r(4).estadoEvidencia !== 'posible_contradiccion',
    '20e. Sin falsos positivos por ausencia de citas: sin evidencia evaluada no hay «dato sin respaldo», y la selección nunca crea defectos (solo candidaturas)')
  verificar(r(7).razones.includes('atribucion') && s2.unidades.some((u) => u.razones.includes('cronologia_o_causa')) && senalesDeRevision('La alianza quedó sellada de manera indiscutible.').includes('absoluto'),
    '20f. Señales generales: atribución de acciones, relaciones cronológicas o causales y certeza categórica («indiscutible») priorizan sin reglas de un tema')
  const linea = lineaSeleccionConceptual(s1, 'chat')
  verificar(/candidatas=\d+ pendientes_presupuesto=\d+ cobertura_unidades=\d+\/\d+ extractos_unicos=\d+ referencias=\d+ reutilizadas=\d+ riesgos=/.test(linea) && !/[áéíóúñ¿«]/i.test(linea),
    `20g. Telemetría: candidatas, pendientes por presupuesto, cobertura de unidades (parcial, nunca «validación completa»), extractos únicos, referencias reutilizadas y señales; solo conteos («${linea.slice(linea.indexOf('candidatas'))}»)`)
  // Títulos de fuentes: cuerpo truncado → nombre del archivo o denominación neutral; nunca se inventa ni se altera el URL.
  const PDF = 'https://www.gob.mx/cms/uploads/attachment/file/3175/fasciculo_3_momentos_estelares.pdf'
  const HASH = 'https://www.gob.mx/cms/uploads/attachment/file/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822c.pdf'
  const titulo = (url: string, buscador: string) => seleccionarFuentesExternas({ resultados: new Map([[url, buscador]]), citadas: new Set([url]), inspecciones: new Map([[url, { url, formato: 'pdf', titulo: null, ultimaReforma: null, texto: '' }]]) as never, respuesta: 'x', historico: false, consultadoEn: '2026-12-28T00:00:00Z' }).fuentes[0]
  const truncado = titulo(PDF, '1 la Consumación de la Independencia Introducción Después de la Muerte de Don')
  const neutral = titulo(HASH, '1 la consumación de la independencia de')
  const legitimo = titulo(PDF, 'Introducción a la Consumación de la Independencia')
  verificar(esCuerpoTruncado('1 la Consumación de la Independencia Introducción Después de la Muerte de Don') && !esCuerpoTruncado('Introducción a la Ley General de Educación') && !esCuerpoTruncado('Programa Sectorial de Educación 2020-2024') && !esCuerpoTruncado('1821: la consumación de la Independencia')
      && truncado?.titulo === 'Fasciculo 3 momentos estelares — Gobierno de México (PDF)' && truncado.url === PDF && nombreDeArchivo(HASH) === null && neutral?.titulo === 'Gobierno de México (PDF)' && neutral.url === HASH
      && legitimo?.titulo === 'Introducción a la Consumación de la Independencia — Gobierno de México (PDF)',
    `20h. Títulos: el fragmento truncado del buscador se sustituye por el nombre descriptivo del archivo («${truncado?.titulo}») o una denominación neutral; un título legítimo con «Introducción» o cifras se conserva; el URL no cambia`)
}

// ============================================================
// 21. Marcas de cita web simuladas (prueba real del 28-dic, 17:15): «[n-m]»
//     escritas como texto en lugar de la cita nativa; se retiran sin
//     asociarlas a nada, solo si son inequívocas
// ============================================================
{
  const { FiltroMarcasCitaWeb, quitarMarcasCitaWeb } = await import('../lib/acervo/citas')
  const { estructuraDe } = await import('../lib/verificacion/reactivos')
  const { unidadesPorRenglon } = await import('../lib/documentGen/unidadesDocumento')
  const R = JSON.parse(readFileSync('scripts/fixtures/acervo/r56-marcas-cita-web.json', 'utf8')) as { resultados_busqueda: number; texto_crudo: string; texto_entregado: string }
  const MARCA = /\[\d{1,2}-\d{1,2}\]/g
  const limpio = quitarMarcasCitaWeb(R.texto_entregado, R.resultados_busqueda)
  verificar(limpio.detectadas === 18 && limpio.retiradas === 18 && !MARCA.test(limpio.texto),
    `21a. Las 18 marcas residuales del examen real se detectan y se retiran (${limpio.detectadas} detectadas, ${limpio.retiradas} retiradas)`)
  // Contenido educativo íntegro: el resultado es exactamente el texto sin las marcas (y su espacio previo), nada más.
  verificar(limpio.texto === R.texto_entregado.replace(/ \[\d{1,2}-\d{1,2}\]/g, '') && limpio.texto.split('\n').length === R.texto_entregado.split('\n').length,
    '21b. Contenido educativo íntegro: solo desaparecen las marcas; renglones, puntuación y texto se conservan')
  // Stream en trozos de 1 a 13 caracteres = texto completo.
  const f = new FiltroMarcasCitaWeb(() => R.resultados_busqueda)
  let enStream = '', i = 0, n = 1
  while (i < R.texto_crudo.length) { enStream += f.agregar(R.texto_crudo.slice(i, i + n)); i += n; n = n % 13 + 1 }
  enStream += f.cerrar()
  const completo = quitarMarcasCitaWeb(R.texto_crudo, R.resultados_busqueda)
  verificar(enStream === completo.texto && f.cuenta.retiradas === 18 && f.cuenta.detectadas === 18,
    '21c. En el stream (trozos de 1 a 13 caracteres) el resultado y los conteos son idénticos al texto completo')
  // Expresiones legítimas de otras materias y casos no inequívocos: se conservan.
  const legitimos = [
    'Ubica en la recta numérica el intervalo [3-5] y marca sus extremos.',
    'El conjunto solución es x ∈ [1-4].',
    'Puntaje [1-4]',
    'Calcula: 7 − [2-3] = ?',
    'Véase el anexo [A-2]. Revisa la tabla [1–2].',
    '```\nprint(lista[1-2]). [1-2]\n```',
    'Fin de la explicación. [12-3]',
    'Las páginas [10-12] del libro de texto.',
  ]
  const conservados = legitimos.every((t) => quitarMarcasCitaWeb(t, 10).texto === t) && quitarMarcasCitaWeb('Fin. [4-6]', 0).texto === 'Fin. [4-6]'
  verificar(conservados,
    '21d. Protección: intervalos, conjuntos, puntajes, operaciones, referencias, código, índices imposibles y turnos sin búsqueda web se conservan intactos')
  // Claves del acervo intercaladas: se conservan para su propio filtro, con su renglón limpio.
  const mixto = quitarMarcasCitaWeb('El Plan de Iguala se proclamó en 1821. [4-6] [E2]\nOtra línea.', 10)
  const citasMixto = quitarCitasAcervo(mixto.texto)
  verificar(mixto.texto === 'El Plan de Iguala se proclamó en 1821. [E2]\nOtra línea.' && citasMixto.citas.length === 1 && citasMixto.citas[0].clave === 'E2' && citasMixto.citas[0].oracion === 'El Plan de Iguala se proclamó en 1821.' && citasMixto.texto === 'El Plan de Iguala se proclamó en 1821.\nOtra línea.',
    '21e. Las claves válidas del acervo se conservan y se registran con su renglón ya limpio')
  // Citas nativas y anclas: un bloque citado con marcas, normalizado, produce las MISMAS anclas que sin marcas.
  const URL = 'https://www.gob.mx/fuente-oficial'
  const lineaA = 'El Ejército Trigarante entró a la Ciudad de México el 27 de septiembre de 1821.'
  const citas = [{ url: URL, citado: 'El 27 de septiembre de 1821 el Ejército Trigarante entró a la Ciudad de México.' }]
  const textoLimpio = `Examen\n${lineaA}\nOtra explicación.`
  const sinMarcas = evaluarEvidencias(evidenciasWeb([{ texto: lineaA, citas }], new Set([URL])), textoLimpio)
  const conMarcas = quitarMarcasCitaWeb(`${lineaA} [2-1] [5-1]`, 10).texto
  const normalizado = evaluarEvidencias(evidenciasWeb([{ texto: conMarcas, citas }], new Set([URL])), quitarMarcasCitaWeb(`Examen\n${lineaA} [2-1] [5-1]\nOtra explicación.`, 10).texto)
  const anclas = (r: typeof sinMarcas) => JSON.stringify([...r.anclasPorClave.entries()])
  verificar(sinMarcas.evaluadas.some((e) => e.valida) && anclas(sinMarcas) === anclas(normalizado) && JSON.stringify(sinMarcas.evaluadas.map((e) => [e.valida, e.oracion])) === JSON.stringify(normalizado.evaluadas.map((e) => [e.valida, e.oracion])),
    '21f. Citas nativas conservadas: con la normalización, las evidencias válidas y las anclas son idénticas a las de un texto sin marcas')
  // Word y PDF: el documento canónico (texto normalizado) tiene la misma estructura y unidades que el original.
  const eO = estructuraDe(R.texto_entregado), eL = estructuraDe(limpio.texto)
  verificar(eL.reactivos.length === 10 && eO.reactivos.length === eL.reactivos.length && JSON.stringify(unidadesPorRenglon(R.texto_entregado)) === JSON.stringify(unidadesPorRenglon(limpio.texto)) && !MARCA.test(limpio.texto),
    '21g. Contenido para Word y PDF: mismas unidades de paginación y 10 reactivos, sin marcas (Chat, Copiar y documento salen del mismo texto)')
  const ruta = readFileSync('app/api/chat/route.ts', 'utf8')
  const bloque21 = bloque  // bloque de evidencia real del inicio de esta suite
  verificar(/\[CITAS_WEB\] nativas=\$\{citasNativas\} marcas_detectadas=\$\{marcasWeb\.detectadas\} marcas_retiradas=\$\{marcasWeb\.retiradas\} evidencias_validas=/.test(ruta) && /sin_citas_nativas/.test(ruta) && !/cobertura=\$\{[^}]*completa/.test(ruta)
      && /cita nativa que la herramienta adjunta/.test(bloque21) && /nunca la simules con números ni claves entre corchetes/.test(bloque21),
    '21h. Telemetría por separado (nativas, detectadas, retiradas, válidas, anclas; sin nativas = cobertura parcial) e instrucción que distingue claves del acervo y citas nativas')
}

// ============================================================
// 22. Tema central, subtemas y encuadre (prueba real de fotosíntesis, 28-dic
//     18:21; recuperación REAL de E2E en solo lectura): la frecuencia en lo
//     recuperado no invalida el concepto que originó la búsqueda
// ============================================================
{
  const { analizarConsulta, nucleoDeConsulta } = await import('../lib/acervo/recuperar')
  const pol = await import('../lib/acervo/politicaFuentes')
  const { construirHerramientaConsultaOficial, MAX_USOS_MATERIAL } = await import('../lib/fuentesOficiales')
  type Conjunto = { factual: PiezaEvidencia['fragmento'][]; curricular: PiezaEvidencia['fragmento'][] }
  const F = JSON.parse(readFileSync('scripts/fixtures/acervo/r57-fotosintesis-recuperacion.json', 'utf8')) as { mensaje: string; anteriores: Conjunto; nuevos: Conjunto }
  const destino = { contextoFijo: { nivel: 'primaria' as const, grado: 5, fase: 5 }, faseGrupo: 5, curricular: true }
  let terminosUsados: string[] = []
  const sb = (c?: Conjunto) => ({ rpc: async (_: string, a: { p_autoridad: string; p_terminos: string[] }) => { terminosUsados = a.p_terminos; const x = c ?? F.nuevos; return { data: a.p_autoridad === 'factual' ? x.factual : x.curricular, error: null } } }) as never
  const pagina = (p: { fragmento: PiezaEvidencia['fragmento'] }) => `${p.fragmento.identidad}@${p.fragmento.pagina}`
  const e = (await prepararEvidenciaAcervo(sb(), F.mensaje, destino as never))!
  const propias = e.piezas.filter((p) => !p.complementaria && p.fragmento.autoridad === 'factual').map(pagina)
  verificar(propias[0] === 'edu:sep:nuestros-saberes-5@122' && !e.piezas.some((p) => pagina(p) === 'edu:sep:nuestros-saberes-2@199') && JSON.stringify(e.pertinencia?.encuadre) === '["necesitan","realizarla","generan"]' && !terminosUsados.some((t) => ['necesitan', 'realizarla', 'generan'].includes(t)),
    `22a. Fotosíntesis (caso real): NS5 p. 122 es la evidencia propia; el encuadre del encargo («necesitan», «realizarla», «generan») no se busca ni decide (${e.piezas.map(pagina).join(' ')})`)
  // Aun con la recuperación ANTERIOR (que traía NS2 p. 199), el fragmento ajeno no gana.
  const ant = (await prepararEvidenciaAcervo(sb(F.anteriores), F.mensaje, destino as never))!
  verificar(!ant.piezas.some((p) => pagina(p) === 'edu:sep:nuestros-saberes-2@199') && ant.piezas.some((p) => pagina(p) === 'edu:sep:nuestros-saberes-5@122') && F.anteriores.factual.some((f) => `${f.identidad}@${f.pagina}` === 'edu:sep:nuestros-saberes-2@199'),
    '22b. NS2 p. 199 (necesidades familiares) se excluye por falta de pertinencia aunque la recuperación la traiga: no trata el tema central')
  const enTodo = F.nuevos.factual.filter((f) => /fotos[ií]ntesis/i.test(f.texto)).length / F.nuevos.factual.length
  verificar(enTodo > 0.35 && JSON.stringify(e.pertinencia?.nucleo) === '["fotosintesis"]' && !e.pertinencia!.distintivos.includes('fotosintesis') && pol.suficienciaDelAcervo(e) === 'suficiente',
    `22c. Concepto central frecuente protegido: «fotosíntesis» está en el ${Math.round(enTodo * 100)} % de lo recuperado y sigue siendo el núcleo (nunca genérico)`)
  // Independencia: mismas piezas y mismos faltantes que antes (núcleo «consumación de la Independencia de México»).
  const R = JSON.parse(readFileSync('scripts/fixtures/acervo/r53-consumacion-quinto.json', 'utf8')) as { mensaje: string; factual: PiezaEvidencia['fragmento'][]; curricular: PiezaEvidencia['fragmento'][] }
  const ind = (await prepararEvidenciaAcervo(sb({ factual: R.factual, curricular: R.curricular }), R.mensaje, destino as never))!
  verificar(ind.piezas.filter((p) => p.fragmento.autoridad === 'factual').map((p) => p.fragmento.pagina).join(',') === '217,220' && JSON.stringify(ind.pertinencia?.faltantes) === '["tres","garantias","trigarante"]' && JSON.stringify(ind.pertinencia?.nucleo) === '["consumacion","independencia","mexico"]',
    '22d. Independencia conservada: NS5 pp. 217 y 220, faltantes «tres», «garantías», «trigarante» (el núcleo se trata como unidad)')
  // Encuadre por su función en la frase, en distintas materias; nunca por lista.
  const t = (m: string) => analizarConsulta(m)
  const casos = [
    t('Examen sobre los cambios de estado que se producen al calentar el agua'),
    t('Cuestionario sobre los animales que viven en el desierto'),
    t('Examen sobre los productos notables y su factorización'),
    t('Cuestionario sobre las necesidades básicas de los seres vivos'),
    t('¿Cuándo se firmó el Plan de Iguala?'),
    t('Actividad sobre las palabras que necesitan acento'),
  ]
  verificar(casos[0].encuadre.includes('producen') && casos[0].terminos.includes('calentar')
      && casos[1].encuadre.includes('viven') && casos[1].terminos.includes('animales')
      && casos[2].terminos.includes('productos') && JSON.stringify(nucleoDeConsulta('Examen sobre los productos notables y su factorización')) === '["productos","notables"]'
      && casos[3].terminos.includes('necesidades') && casos[4].terminos.includes('firmo') && casos[5].terminos.includes('acento')
      && JSON.stringify(nucleoDeConsulta('Hazme un examen de quinto grado', null)) === '[]' && JSON.stringify(nucleoDeConsulta('x', 'Ecosistemas, cadenas alimentarias')) === '["ecosistemas"]',
    '22e. Encuadre contextual en distintas materias: el verbo de una cláusula relativa («que se producen», «que viven») es encuadre; «productos notables», «necesidades básicas» o «firmó» en una pregunta siguen siendo tema; el tema de Nivel0 manda')
  // Pertinencia ≠ suficiencia: el tema central hallado no cubre un subtema que la
  // recuperación no tiene (la misma recuperación real, con un subtema más pedido) → parcial y complemento oficial.
  const conSubtema = (await prepararEvidenciaAcervo(sb(), F.mensaje.replace('y su importancia', ', la clorofila y su importancia'), destino as never))!
  const decision = pol.politicaDeRecuperacion({ material: true, explicita: true, vigencia: false, normativa: false, nivel0: true, acervo: pol.suficienciaDelAcervo(conSubtema) })
  verificar(conSubtema.piezas.some((p) => pagina(p) === 'edu:sep:nuestros-saberes-5@122') && pol.suficienciaDelAcervo(conSubtema) === 'parcial' && JSON.stringify(conSubtema.pertinencia?.faltantes) === '["clorofila"]' && pol.instruccionComplementoOficial(conSubtema.pertinencia!.faltantes!).includes('«clorofila»') && decision.motivo === 'acervo_parcial' && decision.externa,
    `22f. Pertinencia ≠ suficiencia: NS5 p. 122 trata el tema central pero no «clorofila» → acervo parcial y complementación oficial solo de ese subtema (faltantes: ${conSubtema.pertinencia?.faltantes?.join(', ')})`)
  const ruta = readFileSync('app/api/chat/route.ts', 'utf8')
  verificar(construirHerramientaConsultaOficial(MAX_USOS_MATERIAL).max_uses === 1 && construirHerramientaConsultaOficial().max_uses === 3 && /construirHerramientaConsultaOficial\(materialDelTurnoFuentes \? MAX_USOS_MATERIAL : undefined\)/.test(ruta),
    '22g. Una búsqueda complementaria por turno de material educativo, aplicada por la herramienta (max_uses=1); las consultas normativas o de vigencia conservan su límite')
  const revisor = readFileSync('lib/chat/edicionParcial.ts', 'utf8')
  const criterio = revisor.slice(revisor.indexOf('Distingue: simplificar'), revisor.indexOf('también simplifica.') + 20)
  verificar(/omitir detalle sin volverse falso/.test(criterio) && /afirmación universal comprobada/.test(criterio) && /no son equivalentes/.test(criterio) && /Una fuente oficial respalda que lo dice, no que sea exacto/.test(criterio) && !/fotos[ií]ntesis|glucosa|ox[ií]geno|independencia|iturbide/i.test(criterio) && criterio.length < 500,
    '22h. Criterios del revisor compactos y generales: simplificación vs. error, generalización vs. universal, conceptos relacionados no equivalentes, fuente oficial ≠ exactitud; sin temas')
}

// ============================================================
// 23. Independencia de las citas del acervo (prueba real del 29-dic 01:29: una
//     cita en un renglón negado anulaba todas las de la misma página) y
//     correspondencia con el contenido FINAL tras una reparación
// ============================================================
{
  const F = JSON.parse(readFileSync('scripts/fixtures/acervo/r57-fotosintesis-recuperacion.json', 'utf8')) as { nuevos: { factual: PiezaEvidencia['fragmento'][] } }
  const p122 = F.nuevos.factual.filter((f) => f.identidad === 'edu:sep:nuestros-saberes-5' && f.pagina === 122).map((f) => `${f.encabezado} ${f.texto}`).join(' ')
  const T = ['📝 EXAMEN', '', '1. ¿Qué sustancia de alta energía produce la planta?', 'a) Glucosa', 'b) Sal', '', '2. ¿Qué gas liberan las plantas?', 'a) Oxígeno', 'b) Nitrógeno', '', '3. ¿Qué usa la planta además del agua?', 'a) Dióxido de carbono', 'b) Arena', '',
    '🔑 CLAVE DE RESPUESTAS', '',
    '1. Respuesta correcta: a) Glucosa', 'La glucosa es el azúcar de alta energía que se produce en la fotosíntesis.', '',
    '2. Respuesta correcta: a) Oxígeno', 'El oxígeno es un subproducto de la fotosíntesis que va a la atmósfera.', '',
    '3. Respuesta correcta: a) Dióxido de carbono', 'La energía solar no es un ingrediente material de la fotosíntesis.'].join('\n')
  const cita = (oracion: string) => ({ clave: 'E1', fuente: 'edu:sep:nuestros-saberes-5@122', procedencia: 'acervo' as const, oracion, respaldo: p122 })
  const valida1 = cita('La glucosa es el azúcar de alta energía que se produce en la fotosíntesis.')
  const valida2 = cita('El oxígeno es un subproducto de la fotosíntesis que va a la atmósfera.')
  const negada = cita('La energía solar no es un ingrediente material de la fotosíntesis.')
  const { evaluadas, anclasPorClave } = evaluarEvidencias([valida1, valida2, negada], T)
  verificar(evaluadas[0].valida && evaluadas[1].valida && !evaluadas[2].valida && evaluadas[2].motivo === 'polaridad' && (anclasPorClave.get('E1') ?? []).length === 2,
    `23a. Citas independientes de una misma página: la cita en un renglón negado se rechaza (polaridad) y las otras dos se conservan con sus anclas (${evaluadas.map((e) => e.valida ? 'válida' : e.motivo).join(', ')})`)
  // Tras una reparación, la oración citada que ya no está en el contenido final no respalda nada; las demás siguen.
  const reparado = T.replace('El oxígeno es un subproducto de la fotosíntesis que va a la atmósfera.', 'El oxígeno que se libera va a la atmósfera.')
  const tras = evaluarEvidencias([valida1, valida2], reparado).evaluadas
  verificar(tras[0].valida && !tras[1].valida && tras[1].motivo === 'fuera_del_contenido_final',
    '23b. Después de una reparación, la cita cuya oración ya no existe en el contenido final se invalida (fuera_del_contenido_final); la cita no afectada se conserva')
  // La web conserva su unidad de asociación: una oración fallida en el renglón citado anula la asociación W completa.
  const web = (oracion: string) => ({ clave: 'W1', fuente: 'https://www.gob.mx/x', procedencia: 'web_oficial' as const, oracion, respaldo: p122 })
  const w = evaluarEvidencias([web('La glucosa es el azúcar de alta energía que se produce en la fotosíntesis.'), web('La energía solar no es un ingrediente material de la fotosíntesis.')], T).evaluadas
  verificar(!w[0].valida && !w[1].valida,
    '23c. La asociación web (clave W del renglón citado) sigue validándose completa: los controles de atribución no se relajan')
}

console.log('')
if (fallos) { console.error(`${fallos} prueba(s) fallaron.`); process.exit(1) }
console.log('Todas las pruebas pasaron.')
})()
