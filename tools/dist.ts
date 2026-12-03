/**
 * `pnpm dist`: gera o instalador com uma versão nova a cada build (AAAA.MDD.HHmm), para o Windows e o
 * instalador sempre trocarem o app antigo pelo novo (com o mesmo número, a instalação por cima podia
 * deixar a versão velha). A pasta dist é limpa antes; se o HDeck estiver aberto de dentro dela, avisa.
 *
 * Só gera o instalador: nunca publica (`--publish never`), nem na CI, e não precisa de token.
 * Publicar no GitHub Releases é um passo à parte e explícito: `pnpm publicar` (`--publicar`),
 * que exige GH_TOKEN.
 */
import { spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'

const publicar = process.argv.includes('--publicar')
if (publicar && !process.env.GH_TOKEN) {
  console.error('Para publicar, defina GH_TOKEN (token do GitHub com permissão de releases).')
  process.exit(1)
}
const d = new Date()

// Semver sem zeros à esquerda: AAAA.(mês*100+dia).(hora*100+minuto), sempre crescente.
const versao = `${d.getFullYear()}.${(d.getMonth() + 1) * 100 + d.getDate()}.${d.getHours() * 100 + d.getMinutes()}`
try {
  rmSync('dist', { recursive: true, force: true, maxRetries: 3 })
} catch {
  console.error(
    'A pasta dist está em uso (o HDeck foi aberto de dentro dela?). Feche o HDeck e rode de novo.',
  )
  process.exit(1)
}
console.log(`HDeck ${versao}`)
const r = spawnSync(
  'pnpm',
  [
    'exec',
    'electron-builder',
    '--config',
    'build/electron-builder.yml',
    '--win',
    `-c.extraMetadata.version=${versao}`,
    '--publish',
    publicar ? 'always' : 'never',
  ],
  { stdio: 'inherit', shell: true },
)
process.exit(r.status ?? 1)
