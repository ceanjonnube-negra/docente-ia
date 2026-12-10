// Renderizado Markdown de las respuestas del Chat — con ReactMarkdown y
// remarkGfm REALES y la misma cadena que AsistentePanel
// (textoParaMarkdown(texto).replace(/\n/g, "  \n")). Números o signos
// aislados («40.») deben verse como texto; las listas legítimas, los
// bloques de código y los encabezados no cambian.
//   npx tsx scripts/verificar-markdown-chat.tsx

import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { textoParaMarkdown } from '../lib/asistente/textoParaMarkdown'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}
const html = (texto: string) => renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, textoParaMarkdown(texto).replace(/\n/g, '  \n')))
const plano = (h: string) => h.replace(/<[^>]+>/g, '').trim()

// 1. Marcadores aislados: contenido textual visible, sin listas vacías.
for (const t of ['40.', '1.', '100.', '40)', '-', '*', '+']) {
  const h = html(t)
  verificar(h === `<p>${t}</p>`, `1. «${t}» se dibuja como texto literal (${h})`)
}
{
  const h = html('40.\nTambién 8 × 5.')
  verificar(!h.includes('<ol') && !h.includes('<li') && plano(h).startsWith('40.') && plano(h).includes('También 8 × 5.'), `1b. «40.» seguido de otra línea: ambas visibles, sin lista (${h.replace(/\n/g, ' ')})`)
}

// 2. Sin cambios donde no hay marcador aislado.
for (const t of ['40', '40.5', 'El resultado es 40.', '2026. Año', '- [ ] Revisar tareas\n- [x] Pasar lista', 'Título\n-', '# Encabezado', '---']) {
  verificar(textoParaMarkdown(t) === t, `2. «${t.replace(/\n/g, '⏎')}» no se modifica`)
}
verificar(html('40') === '<p>40</p>' && html('40.5') === '<p>40.5</p>', '2b. «40» y «40.5» siguen como párrafo')
verificar(html('Título\n-').startsWith('<h2>'), '2c. Un «-» bajo un párrafo sigue siendo subrayado de encabezado (setext)')

// 3. Listas legítimas: misma estructura.
{
  const t = '1. Uno\n2. Dos\n3. Tres'
  const h = html(t)
  verificar(textoParaMarkdown(t) === t && (h.match(/<li>/g) ?? []).length === 3 && h.startsWith('<ol>'), '3a. Lista ordenada: intacta (3 elementos)')
  const anidada = '1. Paso uno\n   - detalle a\n   - detalle b\n2. Paso dos\n   1. sub uno\n   2. sub dos'
  const ha = html(anidada)
  verificar(textoParaMarkdown(anidada) === anidada && /<ol>\s*<li>Paso uno[\s\S]*<ul>[\s\S]*detalle a[\s\S]*<\/ul>[\s\S]*<li>Paso dos[\s\S]*<ol>[\s\S]*sub dos/.test(ha), '3b. Listas anidadas (ol > ul, ol > ol): intactas')
  const vacio = '1. Uno\n2.\n3. Tres'
  verificar(textoParaMarkdown(vacio) === vacio, '3c. Un elemento vacío DENTRO de una lista no se escapa (estructura respetada)')
  const vinetas = '- Lápiz\n- Cuaderno\n\n-\n\n- Regla'
  verificar(textoParaMarkdown(vinetas) === vinetas, '3d. Viñeta vacía rodeada de elementos de lista: intacta')
  const examen = '📝 EXAMEN\n\n1. ¿Cuánto es 1/2 + 1/4?\na) 3/4\nb) 2/6\n2. Escribe una fracción equivalente a 2/3.'
  verificar(textoParaMarkdown(examen) === examen, '3e. Examen con reactivos numerados: intacto')
}

// 4. Bloques de código: nunca se tocan.
{
  const cercado = 'Ejemplo:\n```\n40.\n-\n1)\n```\nFin'
  const h = html(cercado)
  const codigo = h.match(/<pre><code>([\s\S]*?)<\/code><\/pre>/)?.[1] ?? ''
  verificar(textoParaMarkdown(cercado) === cercado && /^40\.\s*\n-\s*\n1\)/.test(codigo) && !codigo.includes('\\'), '4a. Bloque ``` : contenido literal sin escapes')
  const tilde = '~~~~\n100.\n~~~~'
  verificar(textoParaMarkdown(tilde) === tilde, '4b. Bloque ~~~~ : intacto')
  const sangria = 'Código:\n\n    40.\n    -'
  verificar(textoParaMarkdown(sangria) === sangria, '4c. Código con sangría (4 espacios): intacto')
  const despues = '```\nx\n```\n40.'
  verificar(textoParaMarkdown(despues) === '```\nx\n```\n40\\.' && html(despues).includes('<p>40.</p>'), '4d. Fuera del bloque (después de cerrarlo) sí se corrige')
}

// 5. Presentación y aislamiento en AsistentePanel.
{
  const panel = readFileSync('components/Asistente/AsistentePanel.tsx', 'utf-8')
  const llamadas = panel.match(/<ReactMarkdown remarkPlugins=\{\[remarkGfm\]\}>\{textoParaMarkdown\(ocultarResumenParaGuardar\(m\.texto\)\)\.replace\(\/\\n\/g, "  \\n"\)\}<\/ReactMarkdown>/g) ?? []
  verificar(llamadas.length === 2 && (panel.match(/textoParaMarkdown\(/g) ?? []).length === 2, '5a. Las dos llamadas del Chat usan textoParaMarkdown, y solo ahí (Copiar, guardado y voz siguen con m.texto)')
  const clases = '[&_ol]:list-decimal [&_ul]:list-disc [&_ol]:pl-5 [&_ul]:pl-5 [&_ul.contains-task-list]:list-none [&_ul.contains-task-list]:pl-0'
  verificar((panel.split(clases).length - 1) === 2, '5b. Numeración y viñetas visibles con sangría discreta (pl-5) en ambos contenedores; tareas GFM sin viñeta')
  const original = '40.'
  textoParaMarkdown(original)
  verificar(original === '40.' && !/@tailwindcss\/typography/.test(readFileSync('package.json', 'utf-8')), '5c. Función pura (no altera el texto recibido) y sin dependencias nuevas')
}

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
process.exit(fallos ? 1 : 0)
