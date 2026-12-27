// lib/vigilancia/referencias/catalogo.ts
//
// Catálogo de documentos oficiales de REFERENCIA (clase 'referencia' en
// documentos_oficiales). Solo datos: la identidad se verifica contra el
// contenido recuperado (marcas obligatorias y título oficial extraído del
// propio documento, nunca escrito a mano) y la vigencia con una regla de
// evidencia oficial (lib/vigilancia/referencias/verificar.ts). Agregar un
// documento o una entidad no requiere cambios de estructura.

export type ReglaVigencia =
  // Texto compilado oficial con su última reforma (Cámara de Diputados, congresos).
  | { tipo: 'compilacion_oficial'; marcaReforma: string }
  // Un documento oficial posterior lo cita como aplicable (se verifica la cita):
  // evidencia de uso o reconocimiento, NO de vigencia integral.
  | { tipo: 'reconocido_por'; url: string; hosts: string[]; marca: string; descripcion: string }
  // Calendario: rige dentro de su propio ciclo (fechas del propio documento).
  | { tipo: 'ciclo_propio'; inicio: string; fin: string; marcaInicio: string; marcaFin: string }
  // Abrogado o modificado por otro documento del catálogo (se verifica en el texto de ese documento).
  | { tipo: 'abrogado_por'; identidad: string; marca: string }
  | { tipo: 'modificado_por'; identidad: string; marca: string }
  | { tipo: 'derogado_parcialmente_por'; identidad: string; marca: string }
  // Edición oficial de divulgación (p. ej. SEP) de un instrumento: su vigencia
  // integral no se afirma; se registra su relación declarada.
  | { tipo: 'edicion_oficial'; descripcion: string }
  | { tipo: 'sin_evidencia' }

// Anexo oficial que forma parte de la MISMA versión documental (se verifica
// por contenido y se conserva con su URL directa).
export type AnexoCatalogo = { nombre: string; url: string; hosts: string[]; marcas: string[] }

export type EntradaCatalogo = {
  identidad: string
  fuente: string
  url: string
  hosts: string[]
  dependencia: string
  entidadFuente: string | null // null: federal; si no, clave de dos letras de la entidad (p. ej. NT)
  niveles: string[]
  fases: number[] // vacío: todas las fases
  tipoActo: 'acuerdo' | 'ley' | 'constitucion' | 'calendario' | 'lineamientos' | 'programa' | 'plan'
  // Nombres precisos con que se reconoce en un texto (normalizados al comparar).
  nombres: string[]
  // Marcas que el texto recuperado DEBE contener (normalizadas).
  marcas: string[]
  titulo: { tipo: 'acuerdo'; numero: string } | { tipo: 'fijo'; valor: string }
  // DOF: debe coincidir con la fecha oficial de la URL; null: se extrae del texto verificado.
  fechaPublicacion: string | null
  vigencia: ReglaVigencia
  anexos?: AnexoCatalogo[]
}

const DOF = ['dof.gob.mx', 'www.dof.gob.mx']
const DIPUTADOS = ['www.diputados.gob.mx', 'diputados.gob.mx']
const BASICA = ['preescolar', 'primaria', 'secundaria']
const REFORMA_DOF = 'ultima reforma publicada dof'

export const CATALOGO_REFERENCIAS: EntradaCatalogo[] = [
  {
    identidad: 'ref:dof:5661845', fuente: 'ref-dof', url: 'https://dof.gob.mx/nota_detalle.php?codigo=5661845&fecha=19/08/2022', hosts: DOF,
    dependencia: 'Secretaría de Educación Pública', entidadFuente: null, niveles: BASICA, fases: [2, 3, 4, 5, 6], tipoActo: 'acuerdo',
    nombres: ['Acuerdo número 14/08/22', 'Acuerdo 14/08/22'],
    marcas: ['14/08/22', 'plan de estudio para la educacion preescolar, primaria y secundaria', 'secretaria de educacion publica'],
    titulo: { tipo: 'acuerdo', numero: '14/08/22' }, fechaPublicacion: '2022-08-19',
    vigencia: { tipo: 'modificado_por', identidad: 'ref:dof:5698663', marca: 'se modifica el diverso numero 14/08/22' },
  },
  {
    identidad: 'ref:dof:5698663', fuente: 'ref-dof', url: 'https://dof.gob.mx/nota_detalle.php?codigo=5698663&fecha=15/08/2023', hosts: DOF,
    dependencia: 'Secretaría de Educación Pública', entidadFuente: null, niveles: BASICA, fases: [2, 3, 4, 5, 6], tipoActo: 'acuerdo',
    nombres: ['Acuerdo número 06/08/23', 'Acuerdo 06/08/23'],
    marcas: ['06/08/23', 'se modifica el diverso numero 14/08/22'],
    titulo: { tipo: 'acuerdo', numero: '06/08/23' }, fechaPublicacion: '2023-08-15',
    vigencia: { tipo: 'sin_evidencia' },
  },
  {
    identidad: 'ref:dof:5698664', fuente: 'ref-dof', url: 'https://dof.gob.mx/nota_detalle.php?codigo=5698664&fecha=15/08/2023', hosts: DOF,
    dependencia: 'Secretaría de Educación Pública', entidadFuente: null, niveles: ['inicial'], fases: [1], tipoActo: 'acuerdo',
    nombres: ['Acuerdo número 07/08/23', 'Acuerdo 07/08/23', 'Programa Sintético de la Fase 1'],
    marcas: ['07/08/23', 'educacion inicial', 'fase 1'],
    titulo: { tipo: 'acuerdo', numero: '07/08/23' }, fechaPublicacion: '2023-08-15',
    vigencia: { tipo: 'sin_evidencia' },
  },
  {
    identidad: 'ref:dof:5698665', fuente: 'ref-dof', url: 'https://dof.gob.mx/nota_detalle.php?codigo=5698665&fecha=15/08/2023', hosts: DOF,
    dependencia: 'Secretaría de Educación Pública', entidadFuente: null, niveles: BASICA, fases: [2, 3, 4, 5, 6], tipoActo: 'acuerdo',
    nombres: ['Acuerdo número 08/08/23', 'Acuerdo 08/08/23', 'Programas Sintéticos de las Fases 2 a 6', 'Programas de Estudio para la educación preescolar, primaria y secundaria'],
    marcas: ['08/08/23', 'programas sinteticos de las fases 2 a 6'],
    titulo: { tipo: 'acuerdo', numero: '08/08/23' }, fechaPublicacion: '2023-08-15',
    vigencia: { tipo: 'reconocido_por', url: 'https://dof.gob.mx/nota_detalle.php?codigo=5767455&fecha=08/09/2025', hosts: DOF, marca: 'acuerdo numero 08/08/23', descripcion: 'Acuerdo número 25/09/25 (DOF 08/09/2025) lo cita como referencia aplicable' },
    anexos: [{ nombre: 'Anexo: Programas Sintéticos de las Fases 2 a 6 (edición DOF)', url: 'https://dof.gob.mx/2023/SEP/ANEXO_ACUERDO_080823_FASES_2_A_6.pdf', hosts: DOF, marcas: ['programas sinteticos de las fases 2 a 6'] }],
  },
  {
    identidad: 'ref:dof:5703099', fuente: 'ref-dof', url: 'https://dof.gob.mx/nota_detalle.php?codigo=5703099&fecha=27/09/2023', hosts: DOF,
    dependencia: 'Secretaría de Educación Pública', entidadFuente: null, niveles: BASICA, fases: [2, 3, 4, 5, 6], tipoActo: 'acuerdo',
    nombres: ['Acuerdo número 10/09/23', 'Acuerdo 10/09/23', 'normas generales para la evaluación del aprendizaje, acreditación, promoción, regularización y certificación'],
    marcas: ['10/09/23', 'evaluacion del aprendizaje', 'acreditacion', 'promocion'],
    titulo: { tipo: 'acuerdo', numero: '10/09/23' }, fechaPublicacion: '2023-09-27',
    vigencia: { tipo: 'reconocido_por', url: 'https://www.aefcm.gob.mx/normateca/disposiciones_normativas/DGENAM/archivos-2026/documento-guia-2026-2027.pdf', hosts: ['www.aefcm.gob.mx'], marca: 'debera regirse por el acuerdo numero 10/09/23', descripcion: 'Documento guía 2026-2027 de la Autoridad Educativa Federal en la Ciudad de México: «el docente deberá regirse por el Acuerdo número 10/09/23»' },
  },
  {
    identidad: 'ref:dof:5555921', fuente: 'ref-dof', url: 'https://dof.gob.mx/nota_detalle.php?codigo=5555921&fecha=29/03/2019', hosts: DOF,
    dependencia: 'Secretaría de Educación Pública', entidadFuente: null, niveles: BASICA, fases: [], tipoActo: 'acuerdo',
    nombres: ['Acuerdo número 11/03/19', 'Acuerdo 11/03/19'],
    marcas: ['11/03/19', 'evaluacion del aprendizaje'],
    titulo: { tipo: 'acuerdo', numero: '11/03/19' }, fechaPublicacion: '2019-03-29',
    vigencia: { tipo: 'abrogado_por', identidad: 'ref:dof:5703099', marca: 'se abroga el acuerdo numero 11/03/19' },
  },
  {
    identidad: 'ref:dof:5793645', fuente: 'ref-dof', url: 'https://dof.gob.mx/nota_detalle.php?codigo=5793645&fecha=15/07/2026', hosts: DOF,
    dependencia: 'Secretaría de Educación Pública', entidadFuente: null, niveles: BASICA, fases: [2, 3, 4, 5, 6], tipoActo: 'calendario',
    nombres: ['Acuerdo número 07/07/26', 'Acuerdo 07/07/26', 'calendario escolar 2026-2027', 'calendarios escolares para el ciclo lectivo 2026-2027'],
    marcas: ['07/07/26', 'calendario', '2026-2027'],
    titulo: { tipo: 'acuerdo', numero: '07/07/26' }, fechaPublicacion: '2026-07-15',
    vigencia: { tipo: 'ciclo_propio', inicio: '2026-08-31', fin: '2027-07-09', marcaInicio: '31 de agosto de 2026', marcaFin: '9 de julio de 2027' },
  },
  {
    identidad: 'ref:dof:5767455', fuente: 'ref-dof', url: 'https://dof.gob.mx/nota_detalle.php?codigo=5767455&fecha=08/09/2025', hosts: DOF,
    dependencia: 'Secretaría de Educación Pública', entidadFuente: null, niveles: BASICA, fases: [], tipoActo: 'lineamientos',
    nombres: ['Acuerdo número 25/09/25', 'Acuerdo 25/09/25'],
    marcas: ['25/09/25', 'lineamientos para la prevencion primaria'],
    titulo: { tipo: 'acuerdo', numero: '25/09/25' }, fechaPublicacion: '2025-09-08',
    vigencia: { tipo: 'sin_evidencia' },
  },
  {
    identidad: 'ref:diputados:LGE', fuente: 'ref-diputados', url: 'https://www.diputados.gob.mx/LeyesBiblio/pdf/LGE.pdf', hosts: DIPUTADOS,
    dependencia: 'Congreso de la Unión', entidadFuente: null, niveles: BASICA, fases: [], tipoActo: 'ley',
    nombres: ['Ley General de Educación', 'LGE'],
    marcas: ['ley general de educacion', REFORMA_DOF],
    titulo: { tipo: 'fijo', valor: 'Ley General de Educación' }, fechaPublicacion: null,
    vigencia: { tipo: 'compilacion_oficial', marcaReforma: REFORMA_DOF },
  },
  {
    identidad: 'ref:diputados:LGDNNA', fuente: 'ref-diputados', url: 'https://www.diputados.gob.mx/LeyesBiblio/pdf/LGDNNA.pdf', hosts: DIPUTADOS,
    dependencia: 'Congreso de la Unión', entidadFuente: null, niveles: BASICA, fases: [], tipoActo: 'ley',
    nombres: ['Ley General de los Derechos de Niñas, Niños y Adolescentes', 'LGDNNA'],
    marcas: ['ley general de los derechos de ninas, ninos y adolescentes', REFORMA_DOF],
    titulo: { tipo: 'fijo', valor: 'Ley General de los Derechos de Niñas, Niños y Adolescentes' }, fechaPublicacion: null,
    vigencia: { tipo: 'compilacion_oficial', marcaReforma: REFORMA_DOF },
  },
  {
    identidad: 'ref:diputados:CPEUM', fuente: 'ref-diputados', url: 'https://www.diputados.gob.mx/LeyesBiblio/pdf/CPEUM.pdf', hosts: DIPUTADOS,
    dependencia: 'Congreso de la Unión', entidadFuente: null, niveles: BASICA, fases: [], tipoActo: 'constitucion',
    nombres: ['Constitución Política de los Estados Unidos Mexicanos', 'CPEUM'],
    marcas: ['constitucion politica de los estados unidos mexicanos', REFORMA_DOF],
    titulo: { tipo: 'fijo', valor: 'Constitución Política de los Estados Unidos Mexicanos' }, fechaPublicacion: null,
    vigencia: { tipo: 'compilacion_oficial', marcaReforma: REFORMA_DOF },
  },
  {
    identidad: 'ref:diputados:LGSCMM', fuente: 'ref-diputados', url: 'https://www.diputados.gob.mx/LeyesBiblio/pdf/LGSCMM_300919.pdf', hosts: DIPUTADOS,
    dependencia: 'Congreso de la Unión', entidadFuente: null, niveles: BASICA, fases: [], tipoActo: 'ley',
    nombres: ['Ley General del Sistema para la Carrera de las Maestras y los Maestros', 'LGSCMM'],
    marcas: ['ley general del sistema para la carrera de las maestras y los maestros', 'texto vigente'],
    titulo: { tipo: 'fijo', valor: 'Ley General del Sistema para la Carrera de las Maestras y los Maestros' }, fechaPublicacion: null,
    vigencia: { tipo: 'compilacion_oficial', marcaReforma: 'texto vigente' },
  },
  {
    identidad: 'ref:congreso-nt:ley-educacion', fuente: 'ref-congreso-nt', url: 'https://congresonayarit.gob.mx/wp-content/uploads/QUE_HACEMOS/LEGISLACION_ESTATAL/leyes/educacion_del_estado_de_nayarit_ley_de.pdf', hosts: ['congresonayarit.gob.mx'],
    dependencia: 'Congreso del Estado de Nayarit', entidadFuente: 'NT', niveles: BASICA, fases: [], tipoActo: 'ley',
    nombres: ['Ley de Educación del Estado de Nayarit'],
    marcas: ['ley de educacion del estado de nayarit'],
    titulo: { tipo: 'fijo', valor: 'Ley de Educación del Estado de Nayarit' }, fechaPublicacion: null,
    vigencia: { tipo: 'compilacion_oficial', marcaReforma: 'ultima reforma' },
  },
  {
    identidad: 'ref:sep:programa-sintetico-fase-2', fuente: 'ref-sep', url: 'https://educacionbasica.sep.gob.mx/wp-content/uploads/2024/06/Programa_Sintetico_Fase-2.pdf', hosts: ['educacionbasica.sep.gob.mx'],
    dependencia: 'Secretaría de Educación Pública (Dirección General de Desarrollo Curricular)', entidadFuente: null, niveles: ['preescolar'], fases: [2], tipoActo: 'programa',
    nombres: ['Programa Sintético de la Fase 2', 'Programa de Estudio para la Educación Preescolar: Programa Sintético de la Fase 2'],
    marcas: ['programa de estudio para la educacion preescolar: programa sintetico de la fase 2', 'procesos de desarrollo de aprendizaje', 'lenguajes', 'saberes y pensamiento cientifico'],
    titulo: { tipo: 'fijo', valor: 'Programa de Estudio para la Educación Preescolar: Programa Sintético de la Fase 2' }, fechaPublicacion: null,
    vigencia: { tipo: 'edicion_oficial', descripcion: 'Edición SEP 2024 del Programa Sintético de la Fase 2, establecido por el Acuerdo número 08/08/23; la correspondencia con el anexo publicado en el DOF no se verificó textualmente' },
  },
  {
    identidad: 'ref:sep:programa-sintetico-fase-3', fuente: 'ref-sep', url: 'https://educacionbasica.sep.gob.mx/wp-content/uploads/2024/06/Programa_Sintetico_Fase_3.pdf', hosts: ['educacionbasica.sep.gob.mx'],
    dependencia: 'Secretaría de Educación Pública (Dirección General de Desarrollo Curricular)', entidadFuente: null, niveles: ['primaria'], fases: [3], tipoActo: 'programa',
    nombres: ['Programa Sintético de la Fase 3', 'Programa de Estudio para la Educación Primaria: Programa Sintético de la Fase 3'],
    marcas: ['programa de estudio para la educacion primaria: programa sintetico de la fase 3', 'procesos de desarrollo de aprendizaje', 'lenguajes', 'saberes y pensamiento cientifico'],
    titulo: { tipo: 'fijo', valor: 'Programa de Estudio para la Educación Primaria: Programa Sintético de la Fase 3' }, fechaPublicacion: null,
    vigencia: { tipo: 'edicion_oficial', descripcion: 'Edición SEP 2024 del Programa Sintético de la Fase 3, establecido por el Acuerdo número 08/08/23; la correspondencia con el anexo publicado en el DOF no se verificó textualmente' },
  },
  {
    identidad: 'ref:sep:programa-sintetico-fase-4', fuente: 'ref-sep', url: 'https://educacionbasica.sep.gob.mx/wp-content/uploads/2024/06/Programa_Sintetico_Fase_4.pdf', hosts: ['educacionbasica.sep.gob.mx'],
    dependencia: 'Secretaría de Educación Pública (Dirección General de Desarrollo Curricular)', entidadFuente: null, niveles: ['primaria'], fases: [4], tipoActo: 'programa',
    nombres: ['Programa Sintético de la Fase 4', 'Programa de Estudio para la Educación Primaria: Programa Sintético de la Fase 4'],
    marcas: ['programa de estudio para la educacion primaria: programa sintetico de la fase 4', 'procesos de desarrollo de aprendizaje', 'lenguajes', 'saberes y pensamiento cientifico'],
    titulo: { tipo: 'fijo', valor: 'Programa de Estudio para la Educación Primaria: Programa Sintético de la Fase 4' }, fechaPublicacion: null,
    vigencia: { tipo: 'edicion_oficial', descripcion: 'Edición SEP 2024 del Programa Sintético de la Fase 4, establecido por el Acuerdo número 08/08/23; la correspondencia con el anexo publicado en el DOF no se verificó textualmente' },
  },
  {
    identidad: 'ref:sep:programa-sintetico-fase-5', fuente: 'ref-sep', url: 'https://educacionbasica.sep.gob.mx/wp-content/uploads/2024/06/Programa_Sintetico_Fase_5.pdf', hosts: ['educacionbasica.sep.gob.mx'],
    dependencia: 'Secretaría de Educación Pública (Dirección General de Desarrollo Curricular)', entidadFuente: null, niveles: ['primaria'], fases: [5], tipoActo: 'programa',
    nombres: ['Programa Sintético de la Fase 5', 'Programa de Estudio para la Educación Primaria: Programa Sintético de la Fase 5'],
    marcas: ['programa de estudio para la educacion primaria: programa sintetico de la fase 5', 'procesos de desarrollo de aprendizaje', 'lenguajes', 'saberes y pensamiento cientifico'],
    titulo: { tipo: 'fijo', valor: 'Programa de Estudio para la Educación Primaria: Programa Sintético de la Fase 5' }, fechaPublicacion: null,
    vigencia: { tipo: 'edicion_oficial', descripcion: 'Edición SEP 2024 del Programa Sintético de la Fase 5, establecido por el Acuerdo número 08/08/23; la correspondencia con el anexo publicado en el DOF no se verificó textualmente' },
  },
  {
    identidad: 'ref:sep:programa-sintetico-fase-6', fuente: 'ref-sep', url: 'https://educacionbasica.sep.gob.mx/wp-content/uploads/2024/06/Programa_Sintetico_Fase_6.pdf', hosts: ['educacionbasica.sep.gob.mx'],
    dependencia: 'Secretaría de Educación Pública (Dirección General de Desarrollo Curricular)', entidadFuente: null, niveles: ['secundaria'], fases: [6], tipoActo: 'programa',
    nombres: ['Programa Sintético de la Fase 6', 'Programa de Estudio para la Educación Secundaria: Programa Sintético de la Fase 6'],
    marcas: ['programa de estudio para la educacion secundaria: programa sintetico de la fase 6', 'procesos de desarrollo de aprendizaje', 'lenguajes', 'saberes y pensamiento cientifico'],
    titulo: { tipo: 'fijo', valor: 'Programa de Estudio para la Educación Secundaria: Programa Sintético de la Fase 6' }, fechaPublicacion: null,
    vigencia: { tipo: 'edicion_oficial', descripcion: 'Edición SEP 2024 del Programa Sintético de la Fase 6, establecido por el Acuerdo número 08/08/23; la correspondencia con el anexo publicado en el DOF no se verificó textualmente' },
  },
  {
    identidad: 'ref:sep:plan-de-estudio-2022', fuente: 'ref-sep', url: 'https://educacionbasica.sep.gob.mx/wp-content/uploads/2024/06/Plan-de-Estudio-ISBN-ELECTRONICO.pdf', hosts: ['educacionbasica.sep.gob.mx'],
    dependencia: 'Secretaría de Educación Pública (Dirección General de Desarrollo Curricular)', entidadFuente: null, niveles: BASICA, fases: [2, 3, 4, 5, 6], tipoActo: 'plan',
    nombres: ['Plan de Estudio 2022', 'Plan de Estudios 2022', 'Plan de Estudio para la educación preescolar, primaria y secundaria 2022'],
    marcas: ['plan de estudio para la educacion preescolar, primaria y secundaria', 'direccion general de desarrollo curricular', 'ejes articuladores', 'campos formativos', 'pensamiento critico', 'interculturalidad critica', 'igualdad de genero', 'vida saludable', 'artes y experiencias esteticas'],
    titulo: { tipo: 'fijo', valor: 'Plan de Estudio para la educación preescolar, primaria y secundaria 2022 (edición SEP 2024)' }, fechaPublicacion: null,
    vigencia: { tipo: 'edicion_oficial', descripcion: 'Edición SEP 2024 (ISBN electrónico) del Plan de Estudio establecido por el Acuerdo número 14/08/22, cuyo anexo oficial se publicó en el DOF (https://dof.gob.mx/2022/SEP/ANEXO_DEL_ACUERDO_14_08_22.pdf); correspondencia textual medida ≈81 % con ese anexo (diferencias de formato y de extracción del PDF del DOF)' },
  },
]

// Título oficial de una referencia del catálogo por su URL exacto (null si no
// está catalogada): prevalece sobre metadatos de archivo o títulos de buscador.
export function tituloCanonicoDeUrl(url: string): string | null {
  const e = CATALOGO_REFERENCIAS.find((x) => x.url === url)
  return e ? (e.titulo.tipo === 'fijo' ? e.titulo.valor : e.nombres[0] ?? null) : null
}
