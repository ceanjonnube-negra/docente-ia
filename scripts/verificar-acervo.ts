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
import { terminosDeConsulta } from '../lib/acervo/recuperar'
import { CATALOGO_REFERENCIAS } from '../lib/vigilancia/referencias/catalogo'
import { identificar } from '../lib/vigilancia/referencias/verificar'
import { esIpNoPublica } from '../lib/vigilancia/descargaSegura'
import { AUTORIDADES_TLS } from '../lib/vigilancia/intermediosTls'
import tls from 'node:tls'
import { X509Certificate } from 'node:crypto'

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

console.log('')
if (fallos) { console.error(`${fallos} prueba(s) fallaron.`); process.exit(1) }
console.log('Todas las pruebas pasaron.')
