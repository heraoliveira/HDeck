import { describe, expect, it } from 'vitest'
import {
  escolherVariante,
  filtrarPlaylistMestre,
  LEITURAS_FORA_DA_ESCOLHA,
  lerPlaylistMestre,
  REAPLICAR_A_CADA_MS,
  type VarianteLive,
  VigiaAltura,
  valorDaVariante,
} from '../../src/main/nucleo/lives/qualidade.ts'
import { seletoresDasLives } from '../../src/shared/dados/catalogo.ts'

/** Playlist mestre no formato da Twitch (usher): grupo de vídeo em VIDEO="…", com áudio só no fim. */
function playlistTwitch(variantes: [string, number, number, number][]): string {
  const linhas = ['#EXTM3U', '#EXT-X-TWITCH-INFO:NODE="video-edge",SERVER-TIME="1"']
  for (const [grupo, altura, quadros, bitrate] of variantes) {
    const largura = Math.round((altura * 16) / 9)
    linhas.push(
      `#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="${grupo}",NAME="${grupo}",AUTOSELECT=YES,DEFAULT=YES`,
      `#EXT-X-STREAM-INF:BANDWIDTH=${bitrate},RESOLUTION=${largura}x${altura},CODECS="avc1.4D401F,mp4a.40.2",VIDEO="${grupo}",FRAME-RATE=${quadros}.000`,
      `https://video-weaver.exemplo/v1/playlist/${grupo}.m3u8`,
    )
  }
  linhas.push(
    '#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="audio_only",NAME="audio_only",AUTOSELECT=NO,DEFAULT=NO',
    '#EXT-X-STREAM-INF:BANDWIDTH=160000,CODECS="mp4a.40.2",VIDEO="audio_only"',
    'https://video-weaver.exemplo/v1/playlist/audio.m3u8',
  )
  return linhas.join('\n')
}

/** Playlist mestre no formato do IVS (Kick): sem VIDEO="…" em algumas variantes. */
const playlistKick = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:BANDWIDTH=8500000,RESOLUTION=1920x1080,FRAME-RATE=60.000,CODECS="avc1.64002A,mp4a.40.2"',
  '1080p60/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=1600000,RESOLUTION=852x480,FRAME-RATE=30.000,CODECS="avc1.4D401F,mp4a.40.2"',
  '480p30/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,FRAME-RATE=30.000,CODECS="avc1.4D401E,mp4a.40.2"',
  '360p30/index.m3u8',
].join('\r\n')

const grupos = (v: readonly VarianteLive[]) => v.map((x) => x.grupo)

describe('qualidade das lives', () => {
  it('RN-093 lê só as variantes de vídeo que a transmissão oferece (Twitch), sem o "só áudio"', () => {
    const v = lerPlaylistMestre(
      playlistTwitch([
        ['chunked', 1080, 60, 6_000_000],
        ['720p60', 720, 60, 3_000_000],
        ['360p30', 360, 30, 700_000],
        ['160p30', 160, 30, 230_000],
      ]),
    )
    expect(grupos(v)).toEqual(['chunked', '720p60', '360p30', '160p30'])
    expect(v.find((x) => x.grupo === '160p30')).toEqual({
      grupo: '160p30',
      altura: 160,
      quadros: 30,
      bitrate: 230_000,
    })
  })

  it('RN-093 lê a playlist da Kick (IVS) mesmo sem nome de grupo e com quebra de linha do Windows', () => {
    const v = lerPlaylistMestre(playlistKick)
    expect(v.map((x) => [x.grupo, x.altura, x.quadros])).toEqual([
      ['1080p60', 1080, 60],
      ['480p30', 480, 30],
      ['360p30', 360, 30],
    ])
  })

  it('RN-094 texto que não é playlist mestre (playlist de mídia, HTML, vazio) não tem opções', () => {
    expect(lerPlaylistMestre('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2.0,\nseg1.ts')).toEqual([])
    expect(lerPlaylistMestre('<html>offline</html>')).toEqual([])
    expect(lerPlaylistMestre('')).toEqual([])
    // Resolução inválida e grupos repetidos são ignorados.
    expect(
      grupos(
        lerPlaylistMestre(
          '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=axb,VIDEO="x"\nx\n#EXT-X-STREAM-INF:BANDWIDTH=2,RESOLUTION=10x20,VIDEO="y"\ny\n#EXT-X-STREAM-INF:BANDWIDTH=3,RESOLUTION=10x20,VIDEO="y"\ny',
        ),
      ),
    ).toEqual(['y'])
  })

  const T = (g: string): [string, number, number, number] => {
    const [a, q] = g.split('p').map(Number) as [number, number]
    return [g, a, q, a * 1000 + q]
  }
  it.each([
    [['160p30', '360p30', '480p30', '720p60'], '160p30'],
    [['360p30', '480p30', '720p60'], '360p30'],
    [['480p30', '720p30', '1080p60'], '480p30'],
    [['720p30', '1080p60'], '720p30'],
  ])('RN-093 menor disponível: entre %j escolhe %s', (oferecidas, esperado) => {
    const v = lerPlaylistMestre(playlistTwitch([...oferecidas].reverse().map(T)))
    expect(escolherVariante(v, 'minima')?.grupo).toBe(esperado)
  })

  it('RN-093 na mesma altura desempata pelos menores quadros e depois pelo menor bitrate', () => {
    const v: VarianteLive[] = [
      { grupo: '360p60', altura: 360, quadros: 60, bitrate: 900 },
      { grupo: '360p30b', altura: 360, quadros: 30, bitrate: 800 },
      { grupo: '360p30a', altura: 360, quadros: 30, bitrate: 700 },
      { grupo: '480p30', altura: 480, quadros: 30, bitrate: 100 },
    ]
    expect(escolherVariante(v, 'minima')?.grupo).toBe('360p30a')
    expect(escolherVariante(v, '360p')?.grupo).toBe('360p30a')
  })

  it('RN-093 transmissão com uma qualidade só usa essa', () => {
    const v = lerPlaylistMestre(playlistTwitch([['chunked', 1080, 60, 6_000_000]]))
    expect(escolherVariante(v, 'minima')?.grupo).toBe('chunked')
    expect(escolherVariante(v, '160p')?.grupo).toBe('chunked')
  })

  it('RN-095 qualidade manual que existe é usada como escolhida', () => {
    const v = lerPlaylistMestre(
      playlistTwitch([
        ['160p30', 160, 30, 1],
        ['360p30', 360, 30, 2],
        ['480p30', 480, 30, 3],
        ['720p30', 720, 30, 4],
        ['720p60', 720, 60, 5],
      ]),
    )
    expect(escolherVariante(v, '160p')?.grupo).toBe('160p30')
    expect(escolherVariante(v, '360p')?.grupo).toBe('360p30')
    expect(escolherVariante(v, '480p')?.grupo).toBe('480p30')
    expect(escolherVariante(v, '720p')?.grupo).toBe('720p30')
  })

  it('RN-095 qualidade manual que não existe: a maior que não passa dela; se todas passam, a menor', () => {
    const v = lerPlaylistMestre(
      playlistTwitch([
        ['360p30', 360, 30, 2],
        ['720p60', 720, 60, 5],
      ]),
    )
    expect(escolherVariante(v, '160p')?.grupo).toBe('360p30') // não força um 160p que não existe
    expect(escolherVariante(v, '480p')?.grupo).toBe('360p30')
    expect(escolherVariante(v, '720p')?.grupo).toBe('720p60')
  })

  it('RN-085 Automática da plataforma e lista vazia não escolhem nada', () => {
    const v = lerPlaylistMestre(playlistKick)
    expect(escolherVariante(v, 'auto')).toBeNull()
    expect(escolherVariante([], 'minima')).toBeNull()
    expect(escolherVariante([], '160p')).toBeNull()
    expect(escolherVariante(v, 'estranho')?.grupo).toBe('360p30')
  })

  it('RN-093 o valor gravado segue o formato de cada player (catálogo de seletores)', () => {
    const s = seletoresDasLives()
    const v: VarianteLive = { grupo: '360p30', altura: 360, quadros: 30, bitrate: 1 }
    expect(valorDaVariante(s.twitch.qualidade.modelo, v)).toBe('{"default":"360p30"}')
    expect(s.twitch.qualidade.chave).toBe('video-quality')
    expect(valorDaVariante(s.kick.qualidade.modelo, v)).toBe('360')
    expect(s.twitch.qualidade.auto).toBe('{"default":"auto"}')
    expect(s.kick.qualidade.auto).toBe('auto')
  })
})

describe('lives: vigia da qualidade (RN-094)', () => {
  it('RN-094 a qualidade mostrada é a real do vídeo; fora da escolhida por 4 leituras, aplica de novo, no máximo a cada 10 min', () => {
    const v = new VigiaAltura()
    let t = 0
    const ler = (altura: number) => {
      t += 30_000
      return v.ler(160, altura, t)
    }
    expect(ler(160)).toEqual({ emUso: null, reaplicar: false })
    expect(ler(0)).toBeNull() // sem vídeo tocando: nada muda
    // O player subiu sozinho para 360p: a lista mostra 360p na hora.
    for (let i = 1; i < LEITURAS_FORA_DA_ESCOLHA; i++)
      expect(ler(360)).toEqual({ emUso: '360p', reaplicar: false })
    expect(ler(360)).toEqual({ emUso: '360p', reaplicar: true })
    // Sem ciclo: dentro dos 10 min não aplica de novo, mesmo que continue fora.
    for (let i = 0; i < 8; i++) expect(ler(360)?.reaplicar).toBe(false)
    // Continua fora: passados os 10 min, aplica de novo na próxima leitura.
    t += REAPLICAR_A_CADA_MS
    expect(ler(360)?.reaplicar).toBe(true)
    // Um anúncio curto (menos de 4 leituras) não pede recarga; ao voltar, a escolhida aparece de novo.
    t += REAPLICAR_A_CADA_MS
    ler(720)
    ler(720)
    expect(ler(160)).toEqual({ emUso: null, reaplicar: false })
    expect(ler(720)).toEqual({ emUso: '720p', reaplicar: false })
  })

  describe('RN-093 playlist só com a escolhida', () => {
    const twitch = playlistTwitch([
      ['chunked', 1080, 60, 6000000],
      ['720p60', 720, 60, 3000000],
      ['480p30', 480, 30, 1400000],
      ['360p30', 360, 30, 700000],
      ['160p30', 160, 30, 230000],
    ])

    it('RN-093 o player da Twitch recebe só a menor variante (sem as outras nem o áudio)', () => {
      const f = filtrarPlaylistMestre(twitch, 'minima')
      expect(f).not.toBeNull()
      expect(grupos(lerPlaylistMestre(f ?? ''))).toEqual(['160p30'])
      expect(f).toContain('#EXT-X-TWITCH-INFO')
      expect(f).toContain('GROUP-ID="160p30"')
      expect(f).not.toContain('GROUP-ID="360p30"')
      expect(f).not.toContain('audio_only')
      expect(f).not.toContain('playlist/360p30.m3u8')
      expect(f).toContain('https://video-weaver.exemplo/v1/playlist/160p30.m3u8')
    })

    it('RN-095 qualidade manual: fica só a maior que não passa da escolhida', () => {
      expect(grupos(lerPlaylistMestre(filtrarPlaylistMestre(twitch, '480p') ?? ''))).toEqual(['480p30'])
    })

    it('RN-093 Kick (IVS, sem VIDEO=) recebe só a menor; endereços relativos ficam certos', () => {
      const f = filtrarPlaylistMestre(playlistKick, 'minima') ?? ''
      expect(grupos(lerPlaylistMestre(f))).toEqual(['360p30'])
      expect(f.split('\n').filter((l) => l && !l.startsWith('#'))).toEqual(['360p30/index.m3u8'])
    })

    it('RN-093 Automática, playlist de mídia ou só a escolhida: nada muda', () => {
      expect(filtrarPlaylistMestre(twitch, 'auto')).toBeNull()
      expect(
        filtrarPlaylistMestre('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2.0,\nseg1.ts', 'minima'),
      ).toBeNull()
      const so = filtrarPlaylistMestre(twitch, 'minima') ?? ''
      expect(filtrarPlaylistMestre(so, 'minima')).toBeNull()
    })
  })
})
