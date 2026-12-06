import type { PlataformaLive } from '@shared/tipos/dominio.ts'

/**
 * RN-096: o estado público do canal, visto de fora do player (sem login, sem cookies). Serve para pegar a
 * página da live que ficou parada no layout de "ao vivo" depois que a transmissão acabou: a página aberta
 * há horas não percebe o fim, mas a página pública do canal (ou a API pública da Kick) já diz que acabou.
 * - `ao_vivo` / `offline`: o que a plataforma diz;
 * - `null`: não deu para saber (erro de rede, resposta estranha, canal inexistente). Nunca vale como offline.
 */
export type EstadoCanal = 'ao_vivo' | 'offline' | null

/** Endereço público consultado para cada plataforma. */
export function urlEstadoCanal(plataforma: PlataformaLive, canal: string): string {
  const c = encodeURIComponent(canal.toLowerCase())
  return plataforma === 'twitch' ? `https://www.twitch.tv/${c}` : `https://kick.com/api/v2/channels/${c}`
}

/**
 * Twitch: a página pública do canal traz, no JSON-LD, `"isLiveBroadcast":true` só quando o canal está ao vivo.
 * Sem ela, só é offline se a resposta for mesmo a página deste canal (senão, não se sabe).
 */
export function lerEstadoTwitch(html: string, canal: string): EstadoCanal {
  if (/"isLiveBroadcast"\s*:\s*true/.test(html)) return 'ao_vivo'
  const c = canal.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const ehDoCanal = new RegExp(`twitch\\.tv/${c}["?/]`, 'i').test(html)
  return ehDoCanal ? 'offline' : null
}

/** Kick: `livestream` é null com o canal offline; com a live no ar, traz `is_live: true`. */
export function lerEstadoKick(texto: string, canal: string): EstadoCanal {
  let j: unknown
  try {
    j = JSON.parse(texto)
  } catch {
    return null
  }
  if (!j || typeof j !== 'object') return null
  const o = j as { slug?: unknown; livestream?: unknown }
  // A Kick troca "_" por "-" no slug de alguns canais: os dois valem como o mesmo canal.
  const norm = (s: string) => s.toLowerCase().replace(/_/g, '-')
  if (typeof o.slug !== 'string' || norm(o.slug) !== norm(canal)) return null
  if (!('livestream' in o)) return null
  if (o.livestream === null) return 'offline'
  if (typeof o.livestream !== 'object') return null
  const l = o.livestream as { is_live?: unknown }
  return l.is_live === false ? 'offline' : 'ao_vivo'
}

export function lerEstadoCanal(plataforma: PlataformaLive, canal: string, texto: string): EstadoCanal {
  return plataforma === 'twitch' ? lerEstadoTwitch(texto, canal) : lerEstadoKick(texto, canal)
}
