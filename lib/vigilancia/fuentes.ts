// lib/vigilancia/fuentes.ts
//
// Registro de fuentes oficiales para la vigilancia diaria (etapa 1,
// verificado el 2026-12-12 con Node 24 y TLS estricto, sin seguir
// redirecciones). Solo fuentes con dominio oficial confirmado; ninguna se
// consulta si no está aquí (lista blanca de hosts). El mecanismo de
// recuperación es determinista en todas las fuentes activas; la búsqueda
// generativa (fuentesOficiales.ts) queda solo como respaldo semanal.
//
// Pendientes (no activas): ver `pendiente` en cada fuente.

export type MecanismoRecuperacion =
  | 'rss'                 // feed RSS 2.0 con fecha por elemento
  | 'indice_fecha'        // índice por fecha (recuperación de días perdidos)
  | 'listado_html'        // listado con fecha y paginación
  | 'busqueda_json'       // búsqueda oficial que responde JSON por rango de fechas
  | 'pagina_huella'       // página cuyo cambio se detecta por huella (no es prueba de cambio normativo)

// Cómo se analiza cada fuente (lib/vigilancia/analizadores.ts).
export type Analizador = 'dof_sumario' | 'dof_indice' | 'gobmx_listado' | 'rss' | 'periodico_na' | 'pagina'

export type TipoFuente = 'gaceta_oficial' | 'legislativa' | 'comunicados' | 'portal'

export type FuenteOficial = {
  clave: string
  // Naturaleza de lo que publica la fuente: solo una gaceta oficial publica
  // normas con efectos jurídicos; un comunicado informa, una fuente
  // legislativa documenta el proceso (iniciativa, dictamen, aprobación).
  tipo: TipoFuente
  analizador: Analizador
  tiposPermitidos: RegExp
  nombre: string
  ambito: 'federal' | 'estatal'
  entidad: string | null        // clave de entidad de RENAPO (CURP), p. ej. NT; null = federal
  host: string                  // único host permitido para esta fuente
  url: string
  mecanismo: MecanismoRecuperacion
  categorias: readonly string[]
  // Fuentes de alcance general (DOF, periódicos oficiales): el prefiltro es
  // temático, nunca por dependencia (otras autoridades publican normas que
  // afectan al magisterio).
  prefiltroTematico: boolean
  activa: boolean
  verificacion: string
  pendiente?: string
}

export const FUENTES_OFICIALES: readonly FuenteOficial[] = [
  {
    clave: 'dof-sumario', tipo: 'gaceta_oficial', analizador: 'dof_sumario', tiposPermitidos: /^(text|application)\/(rss\+)?xml/i,
    nombre: 'Diario Oficial de la Federación — sumario', ambito: 'federal', entidad: null,
    host: 'dof.gob.mx', url: 'https://dof.gob.mx/sumario.xml', mecanismo: 'rss',
    categorias: ['leyes_acuerdos', 'derechos_laborales', 'seguridad_social', 'calendario', 'evaluacion', 'planes_programas', 'carrera_docente', 'administrativas'],
    prefiltroTematico: true, activa: true,
    verificacion: 'RSS 2.0 ISO-8859-1 de la edición del día (26 elementos el 11/12/2026, dependencias de todo el Ejecutivo, Judicial y autónomos). Host sin «www»: www.dof.gob.mx falla por certificado.',
  },
  {
    clave: 'dof-indice', tipo: 'gaceta_oficial', analizador: 'dof_indice', tiposPermitidos: /^text\/html/i,
    nombre: 'Diario Oficial de la Federación — índice por fecha', ambito: 'federal', entidad: null,
    host: 'dof.gob.mx', url: 'https://dof.gob.mx/index.php', mecanismo: 'indice_fecha',
    categorias: [], prefiltroTematico: true, activa: true,
    verificacion: 'index.php?year=&month=&day=&edicion= ; cada fecha anuncia sus ediciones (MAT, VES) y el ejecutor recorre todas las anunciadas, de modo que una edición extraordinaria con código propio también se recupera. Sirve para días perdidos y publicaciones posteriores al cron.',
    pendiente: 'No se observó aún una edición extraordinaria real (solo MAT y VES en la portada y el índice verificados); confirmar su código cuando aparezca.',
  },
  {
    clave: 'sep-prensa', tipo: 'comunicados', analizador: 'gobmx_listado', tiposPermitidos: /^(text|application)\/javascript/i,
    nombre: 'SEP — comunicados (gob.mx)', ambito: 'federal', entidad: null,
    host: 'www.gob.mx', url: 'https://www.gob.mx/sep/archivo/prensa', mecanismo: 'listado_html',
    categorias: ['calendario', 'evaluacion', 'planes_programas', 'carrera_docente', 'administrativas'], prefiltroTematico: false, activa: true,
    verificacion: 'Responde un fragmento JS con HTML incrustado: enlaces /sep/prensa/<slug> y fechas en texto; paginación ?order=DESC&page=N.',
  },
  {
    clave: 'sep-calendario', tipo: 'portal', analizador: 'pagina', tiposPermitidos: /^text\/html/i,
    nombre: 'SEP — calendario escolar', ambito: 'federal', entidad: null,
    host: 'calendarioescolar.sep.gob.mx', url: 'https://calendarioescolar.sep.gob.mx/', mecanismo: 'pagina_huella',
    categorias: ['calendario'], prefiltroTematico: false, activa: false,
    verificacion: 'Página del ciclo 2026-2027 (vigente para escuelas públicas y particulares incorporadas); ciclos anteriores por ruta /AAAA-AAAA. Accesible desde una conexión local.',
    pendiente: 'Inaccesible desde el runtime de Vercel (HTTP 403, iad1, 2026-12-12). Sin recuperación directa; los acuerdos del calendario que se publiquen en el DOF o en comunicados SEP se detectan por esas fuentes, sin que eso sustituya a esta página.',
  },
  {
    clave: 'sep-normas', tipo: 'portal', analizador: 'pagina', tiposPermitidos: /^text\/html/i,
    nombre: 'SEP — la educación y sus normas jurídicas', ambito: 'federal', entidad: null,
    host: 'www.sep.gob.mx', url: 'https://www.sep.gob.mx/es/sep1/sep1_La_Educacion_y_sus_Normas_Juridicas', mecanismo: 'pagina_huella',
    categorias: ['leyes_acuerdos', 'lineamientos'], prefiltroTematico: false, activa: false,
    verificacion: 'Índice HTML (acuerdos secretariales, legislación). Accesible desde una conexión local.',
    pendiente: 'Inaccesible desde el runtime de Vercel (se agota el tiempo, iad1, 2026-12-12). Sin recuperación directa; no se presupone sustituida por otras fuentes.',
  },
  {
    clave: 'diputados-leyes', tipo: 'legislativa', analizador: 'pagina', tiposPermitidos: /^text\/html/i,
    nombre: 'Cámara de Diputados — leyes federales vigentes', ambito: 'federal', entidad: null,
    host: 'www.diputados.gob.mx', url: 'https://www.diputados.gob.mx/LeyesBiblio/index.htm', mecanismo: 'pagina_huella',
    categorias: ['leyes_acuerdos', 'derechos_laborales', 'seguridad_social', 'carrera_docente'], prefiltroTematico: false, activa: false,
    pendiente: 'Recopilación automática deshabilitada hasta resolver la codificación de la página (charset) y el tratamiento propio de las fuentes por huella (títulos genéricos). No afecta las consultas oficiales bajo demanda del Chat.',
    verificacion: 'Índice con fecha de publicación y de última reforma por ley; páginas de reformas verificadas: ref/lge.htm, ref/lgscmm.htm, ref/lissste.htm (última reforma 15/01/2026), ref/lftse.htm (15/01/2026).',
  },
  {
    clave: 'issste-prensa', tipo: 'comunicados', analizador: 'gobmx_listado', tiposPermitidos: /^(text|application)\/javascript/i,
    nombre: 'ISSSTE — comunicados', ambito: 'federal', entidad: null,
    host: 'www.gob.mx', url: 'https://www.gob.mx/issste/archivo/prensa', mecanismo: 'listado_html',
    categorias: ['seguridad_social', 'jubilaciones_pensiones', 'prestaciones'], prefiltroTematico: true, activa: true,
    verificacion: 'Mismo formato que sep-prensa.',
  },
  {
    clave: 'fovissste-prensa', tipo: 'comunicados', analizador: 'gobmx_listado', tiposPermitidos: /^(text|application)\/javascript/i,
    nombre: 'FOVISSSTE — comunicados', ambito: 'federal', entidad: null,
    host: 'www.gob.mx', url: 'https://www.gob.mx/fovissste/archivo/prensa', mecanismo: 'listado_html',
    categorias: ['prestaciones'], prefiltroTematico: true, activa: true,
    verificacion: 'Mismo formato que sep-prensa.',
  },
  {
    clave: 'usicamm', tipo: 'portal', analizador: 'pagina', tiposPermitidos: /^text\/html/i,
    nombre: 'USICAMM', ambito: 'federal', entidad: null,
    host: 'usicamm.sep.gob.mx', url: 'https://usicamm.sep.gob.mx/', mecanismo: 'pagina_huella',
    categorias: ['carrera_docente'], prefiltroTematico: false, activa: false,
    verificacion: 'Dominio oficial (enlazado desde gob.mx/sep); la portada no expone un listado legible.',
    pendiente: 'Sin listado determinista: usar búsqueda generativa semanal acotada al dominio y las publicaciones del DOF.',
  },
  {
    clave: 'nay-periodico-oficial', tipo: 'gaceta_oficial', analizador: 'periodico_na', tiposPermitidos: /^application\/json/i,
    nombre: 'Periódico Oficial del Estado de Nayarit', ambito: 'estatal', entidad: 'NT',
    host: 'periodicooficial.nayarit.gob.mx', url: 'https://periodicooficial.nayarit.gob.mx/controllers/PublicacionesController.php', mecanismo: 'busqueda_json',
    categorias: ['leyes_acuerdos', 'derechos_laborales', 'seguridad_social', 'jubilaciones_pensiones', 'calendario', 'administrativas'], prefiltroTematico: true, activa: true,
    verificacion: 'Búsqueda oficial POST (tipo=fecha|palabra|palabra-fecha) que responde JSON: id, fecha_publicacion, sección, tomo, número, sumario y PDF; probada con un rango de fechas.',
  },
  {
    clave: 'nay-educacion', tipo: 'comunicados', analizador: 'rss', tiposPermitidos: /^application\/(rss\+)?xml/i,
    nombre: 'Secretaría de Educación de Nayarit', ambito: 'estatal', entidad: 'NT',
    host: 'educacion.nayarit.gob.mx', url: 'https://educacion.nayarit.gob.mx/?feed=rss2', mecanismo: 'rss',
    categorias: ['calendario', 'evaluacion', 'carrera_docente', 'administrativas'], prefiltroTematico: false, activa: true,
    verificacion: 'RSS 2.0 (20 elementos; último del 20/11/2026).',
  },
  {
    clave: 'nay-congreso', tipo: 'legislativa', analizador: 'rss', tiposPermitidos: /^application\/(rss\+)?xml/i,
    nombre: 'Congreso del Estado de Nayarit', ambito: 'estatal', entidad: 'NT',
    host: 'congresonayarit.gob.mx', url: 'https://congresonayarit.gob.mx/feed/', mecanismo: 'rss',
    categorias: ['leyes_acuerdos', 'derechos_laborales', 'jubilaciones_pensiones'], prefiltroTematico: true, activa: true,
    verificacion: 'RSS 2.0 (10 elementos; último del 11/12/2026). Iniciativas y aprobaciones: no son vigencia; la vigencia la da el Periódico Oficial.',
  },
  {
    clave: 'nay-sepen', tipo: 'portal', analizador: 'pagina', tiposPermitidos: /^text\/html/i,
    nombre: 'SEPEN — Servicios de Educación Pública del Estado de Nayarit', ambito: 'estatal', entidad: 'NT',
    host: 'sepen.gob.mx', url: 'https://sepen.gob.mx/', mecanismo: 'pagina_huella',
    categorias: ['administrativas', 'carrera_docente'], prefiltroTematico: false, activa: false,
    verificacion: 'El dominio responde, pero el servidor no envía el intermedio (Let\'s Encrypt YR1) y su raíz «ISRG Root YR» no está en el almacén de Node ni del sistema.',
    pendiente: 'Decidir si se confía explícitamente en ISRG Root YR (obtenida de Let\'s Encrypt) solo para *.sepen.gob.mx; nunca desactivar TLS.',
  },
  {
    clave: 'nay-pensiones', tipo: 'portal', analizador: 'pagina', tiposPermitidos: /^text\/html/i,
    nombre: 'Fondo de Pensiones del Estado de Nayarit', ambito: 'estatal', entidad: 'NT',
    host: 'pensiones.nayarit.gob.mx', url: 'https://pensiones.nayarit.gob.mx/', mecanismo: 'pagina_huella',
    categorias: ['jubilaciones_pensiones', 'seguridad_social'], prefiltroTematico: false, activa: false,
    verificacion: 'Dominio oficial (citado en documentos del gobierno estatal); responde 403 a clientes automatizados.',
    pendiente: 'No se elude la protección. Sus lineamientos se publican también en el Periódico Oficial (fuente activa).',
  },
]

export const HOSTS_PERMITIDOS: ReadonlySet<string> = new Set(FUENTES_OFICIALES.filter((f) => f.activa).map((f) => f.host))

// Parámetros de la vigilancia (presupuestos por ejecución). La ventana solo
// limita qué se entrega como NOVEDAD; la memoria normativa y la recuperación
// de días perdidos no dependen de ella.
export const CONFIG_VIGILANCIA = {
  ventanaNovedadDias: 30,
  maxPublicacionesPorFuente: 300,
  maxDiasRecuperacion: 14,
  diasLineaBaseInicial: 30,
  maxPaginasListado: 3,
  maxBytesDescarga: 5 * 1024 * 1024,
  tiempoDescargaMs: 20_000,
  leaseSegundos: 300,
  fuentesEnParalelo: 3,
  // Tiempo por fuente en una corrida: pasado este tiempo no se recupera otro
  // día (la marca queda en el último completo y se retoma en la siguiente).
  tiempoMaxMs: 100_000,
}
