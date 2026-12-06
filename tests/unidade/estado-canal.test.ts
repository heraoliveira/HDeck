import { describe, expect, it } from 'vitest'
import {
  lerEstadoCanal,
  lerEstadoKick,
  lerEstadoTwitch,
  urlEstadoCanal,
} from '../../src/main/nucleo/lives/estado-canal.ts'

/** Recortes do que a página pública da Twitch devolve (JSON-LD e links do próprio canal). */
const twitchAoVivo =
  '<link rel="canonical" href="https://www.twitch.tv/gaules"/><script type="application/ld+json">[{"@type":"VideoObject","publication":{"@type":"BroadcastEvent","isLiveBroadcast":true,"startDate":"2026-12-05T03:14:25Z"}}]</script>'
const twitchOffline =
  '<link rel="canonical" href="https://www.twitch.tv/gratis150ml"/><meta property="og:url" content="https://www.twitch.tv/gratis150ml?lang=pt-br"/>'

describe('estado público do canal (RN-096)', () => {
  it('RN-096 Twitch: "isLiveBroadcast" na página pública é ao vivo; a página do canal sem ele é offline', () => {
    expect(lerEstadoTwitch(twitchAoVivo, 'gaules')).toBe('ao_vivo')
    expect(lerEstadoTwitch(twitchOffline, 'gratis150ml')).toBe('offline')
    expect(lerEstadoTwitch(twitchOffline, 'GRATIS150ML')).toBe('offline')
    // Resposta que não é a página deste canal (bloqueio, erro, outra página): não se sabe.
    expect(lerEstadoTwitch('<html>Access denied</html>', 'gratis150ml')).toBeNull()
    expect(lerEstadoTwitch(twitchOffline, 'gratis150')).toBeNull()
  })

  it('RN-096 Kick: "livestream" nulo é offline, com a live no ar é ao vivo; resposta estranha não se sabe', () => {
    expect(lerEstadoKick('{"slug":"gratis150ml","livestream":null}', 'gratis150ml')).toBe('offline')
    expect(
      lerEstadoKick('{"slug":"gratis150ml","livestream":{"is_live":true,"viewer_count":10}}', 'gratis150ml'),
    ).toBe('ao_vivo')
    expect(lerEstadoKick('{"slug":"x","livestream":{"is_live":false}}', 'x')).toBe('offline')
    expect(lerEstadoKick('{"slug":"ryu-zangetsu","livestream":null}', 'ryu_zangetsu')).toBe('offline')
    expect(lerEstadoKick('{"slug":"outro","livestream":null}', 'gratis150ml')).toBeNull()
    expect(lerEstadoKick('{"slug":"gratis150ml"}', 'gratis150ml')).toBeNull()
    expect(lerEstadoKick('<html>Just a moment...</html>', 'gratis150ml')).toBeNull()
    expect(lerEstadoKick('null', 'gratis150ml')).toBeNull()
  })

  it('RN-096 endereços públicos consultados: a página do canal na Twitch e a API pública do canal na Kick', () => {
    expect(urlEstadoCanal('twitch', 'Gratis150ml')).toBe('https://www.twitch.tv/gratis150ml')
    expect(urlEstadoCanal('kick', 'gratis150ml')).toBe('https://kick.com/api/v2/channels/gratis150ml')
    expect(lerEstadoCanal('kick', 'a', '{"slug":"a","livestream":null}')).toBe('offline')
    expect(lerEstadoCanal('twitch', 'gaules', twitchAoVivo)).toBe('ao_vivo')
  })
})
