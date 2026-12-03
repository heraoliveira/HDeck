/**
 * `pnpm regras` (Seção 15.1): vínculo estrutural entre o docs/REGRAS.md e os testes.
 *
 * - Toda RN ativa precisa aparecer no **nome** de pelo menos um teste (`it`/`test`, inclusive `.each`).
 *   Citar a RN só num comentário ou num texto solto do arquivo não conta.
 * - Nenhum arquivo de teste pode citar RN inexistente; código duplicado no livro é erro.
 * - RN revogada citada num teste e testes sem RN no nome aparecem como aviso no relatório.
 *
 * Gera docs/rastreio.md (RN → arquivo:linha e nome de cada teste). Isto confere o vínculo, não a
 * semântica: se o teste prova mesmo a regra continua dependendo das asserções dele.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

const raiz = process.cwd()
const livro = readFileSync(join(raiz, 'docs/REGRAS.md'), 'utf8')
const RN = /RN-\d{3}/g

type Regra = { codigo: string; texto: string; revogada: boolean }
const regras = new Map<string, Regra>()
const duplicadas: string[] = []
for (const linha of livro.split(/\r?\n/)) {
  const m = linha.match(/^\s*-\s+\*\*(RN-\d{3})\*\*\s*(.*)$/)
  if (!m) continue
  const [, codigo, texto] = m as unknown as [string, string, string]
  if (regras.has(codigo)) duplicadas.push(codigo)
  regras.set(codigo, { codigo, texto: texto.slice(0, 90), revogada: /\[revogada em/i.test(texto) })
}

const arquivos: string[] = []
const andar = (d: string) => {
  for (const n of readdirSync(d)) {
    if (n === 'node_modules' || n === 'fixtures') continue
    const p = join(d, n)
    if (statSync(p).isDirectory()) andar(p)
    else if (/\.(ts|mjs|js)$/.test(n)) arquivos.push(p)
  }
}
andar(join(raiz, 'tests'))

type Teste = { arquivo: string; linha: number; nome: string; codigos: string[] }

const DECLARA = new Set(['it', 'test'])
const PULA = new Set(['skip', 'todo', 'fixme'])

/** `it(...)`, `test(...)`, `it.only(...)`, `it.each(t)(...)`, `test.describe` não. */
function ehDeclaracao(chamada: ts.Expression): boolean {
  if (ts.isIdentifier(chamada)) return DECLARA.has(chamada.text)
  if (ts.isPropertyAccessExpression(chamada)) {
    if (PULA.has(chamada.name.text) || chamada.name.text === 'describe') return false
    return ehDeclaracao(chamada.expression)
  }
  if (ts.isCallExpression(chamada)) return ehDeclaracao(chamada.expression) // it.each([...])
  return false
}

function nomeDe(arg: ts.Expression | undefined): string | null {
  if (!arg) return null
  if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) return arg.text
  if (ts.isTemplateExpression(arg))
    return arg.head.text + arg.templateSpans.map((s) => `\${…}${s.literal.text}`).join('')
  return null
}

const testes: Teste[] = []
const citacoesSoltas = new Map<string, Set<string>>()
const inexistentes: string[] = []
for (const a of arquivos) {
  const texto = readFileSync(a, 'utf8')
  const rel = relative(raiz, a).replaceAll('\\', '/')
  for (const m of texto.matchAll(RN)) {
    if (!regras.has(m[0])) inexistentes.push(`${m[0]} em ${rel}`)
    const set = citacoesSoltas.get(m[0]) ?? new Set<string>()
    set.add(rel)
    citacoesSoltas.set(m[0], set)
  }
  const fonte = ts.createSourceFile(a, texto, ts.ScriptTarget.Latest, true)
  const visitar = (no: ts.Node) => {
    if (ts.isCallExpression(no) && ehDeclaracao(no.expression)) {
      const nome = nomeDe(no.arguments[0])
      // `test.skip(condição, motivo)` dentro de um teste não é declaração: o 2º argumento não é função.
      const fn = no.arguments[1]
      if (nome !== null && fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
        const linha = fonte.getLineAndCharacterOfPosition(no.getStart()).line + 1
        testes.push({ arquivo: rel, linha, nome, codigos: [...new Set(nome.match(RN) ?? [])] })
      }
    }
    ts.forEachChild(no, visitar)
  }
  visitar(fonte)
}

const porRegra = new Map<string, Teste[]>()
for (const t of testes)
  for (const c of t.codigos) {
    const l = porRegra.get(c) ?? []
    l.push(t)
    porRegra.set(c, l)
  }

const ativas = [...regras.values()].filter((r) => !r.revogada)
const semTeste = ativas.filter((r) => !porRegra.has(r.codigo))
const soEmTexto = semTeste.filter((r) => citacoesSoltas.has(r.codigo))
const citamRevogada = [...regras.values()].filter((r) => r.revogada && citacoesSoltas.has(r.codigo))
const testesSemRegra = testes.filter((t) => t.codigos.length === 0)

const celula = (s: string) => s.replaceAll('|', '\\|').replaceAll('\n', ' ')
const linhas = [
  '# Rastreio RN → testes',
  '',
  '> Gerado por `pnpm regras`. Não editar à mão.',
  '>',
  '> Vínculo estrutural: a RN aparece no nome de um teste (`it`/`test`). Citações em comentários não',
  '> contam. Se o teste prova mesmo a regra depende das asserções dele, que a revisão confere.',
  '',
  `Regras ativas: ${ativas.length} · com teste: ${ativas.length - semTeste.length} · testes: ${testes.length} · testes sem RN no nome: ${testesSemRegra.length}`,
  '',
  '| RN | Regra | Testes (arquivo:linha · nome) |',
  '|---|---|---|',
  ...[...regras.values()].map((r) => {
    const ts_ = (porRegra.get(r.codigo) ?? [])
      .sort((a, b) => a.arquivo.localeCompare(b.arquivo) || a.linha - b.linha)
      .map((t) => `${t.arquivo}:${t.linha} · ${celula(t.nome)}`)
    return `| ${r.codigo}${r.revogada ? ' (revogada)' : ''} | ${celula(r.texto)}… | ${ts_.join('<br>') || '—'} |`
  }),
  '',
  '## Testes sem RN no nome',
  '',
  '> Testes técnicos (segurança, contrato, utilitários) podem não ter regra de negócio. Os que',
  '> provam uma regra devem citar a RN no nome.',
  '',
  ...testesSemRegra
    .sort((a, b) => a.arquivo.localeCompare(b.arquivo) || a.linha - b.linha)
    .map((t) => `- ${t.arquivo}:${t.linha} · ${celula(t.nome)}`),
  '',
]
writeFileSync(join(raiz, 'docs/rastreio.md'), linhas.join('\n'))

let falhou = false
if (duplicadas.length > 0) {
  falhou = true
  console.error(`RN duplicada no docs/REGRAS.md: ${duplicadas.join(', ')}`)
}
if (semTeste.length > 0) {
  falhou = true
  console.error(
    `RN ativas sem teste com a RN no nome (${semTeste.length}): ${semTeste.map((r) => r.codigo).join(', ')}`,
  )
  if (soEmTexto.length > 0)
    console.error(`  citadas só em comentários ou textos: ${soEmTexto.map((r) => r.codigo).join(', ')}`)
}
if (inexistentes.length > 0) {
  falhou = true
  console.error(`Testes citam RN inexistente:\n  ${inexistentes.join('\n  ')}`)
}
if (citamRevogada.length > 0)
  console.warn(`Aviso: testes citam RN revogada: ${citamRevogada.map((r) => r.codigo).join(', ')}`)
if (falhou) process.exit(1)
console.log(
  `OK: ${ativas.length} regras ativas, todas no nome de algum teste (${testes.length} testes, ${testesSemRegra.length} sem RN). docs/rastreio.md atualizado.`,
)
