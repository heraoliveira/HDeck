import type { AutomacaoPokeAfk } from '@shared/config/esquema.ts'

/** Dia local (AAAA-MM-DD) de um instante. */
export function diaLocal(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * RN-195: a automação agendada roda uma vez por dia, a partir do horário escolhido (hora local do PC).
 * Se o PC estava desligado no horário, roda assim que o HDeck abrir no mesmo dia.
 */
export function deveRodarAgora(a: AutomacaoPokeAfk, agora: number): boolean {
  if (!a.ligada) return false
  const hoje = diaLocal(agora)
  if (a.ultimoDia === hoje) return false
  const [h, m] = a.horario.split(':').map(Number)
  const d = new Date(agora)
  return d.getHours() * 60 + d.getMinutes() >= (h ?? 0) * 60 + (m ?? 0)
}
