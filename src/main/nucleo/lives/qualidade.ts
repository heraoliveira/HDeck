/**
 * Qualidade das lives (RN-085, RN-093 a RN-095). Funções puras: ler as variantes que a própria
 * transmissão oferece (a playlist HLS mestre que o player baixou) e escolher qual usar.
 * O adaptador das lives é quem captura a playlist e grava a escolha no player.
 */

/** Uma qualidade que a transmissão oferece de verdade. `grupo` é o nome que o player usa (ex.: "160p30"). */
export type VarianteLive = {
  grupo: string
  altura: number
  quadros: number
  bitrate: number
}

/**
 * O que aconteceu com a qualidade de uma live aberta:
 * - `plataforma`: modo Automática, a plataforma decide (nada é gravado além do "auto");
 * - `aplicada`: a escolha foi gravada e o player recarregou com ela, falta conferir o vídeo;
 * - `confirmada`: o vídeo está na altura escolhida;
 * - `nao_confirmada`: o vídeo continua noutra altura (registrado, sem novas tentativas);
 * - `desconhecida`: a transmissão não mostrou suas opções (offline, erro ou player diferente).
 */
export type SituacaoQualidade = 'plataforma' | 'aplicada' | 'confirmada' | 'nao_confirmada' | 'desconhecida'

export type QualidadeLive = {
  situacao: SituacaoQualidade
  escolhida: string | null
  /** RN-094: altura real do vídeo quando não bate com a escolhida (ex.: "360p"); é o que aparece na lista. */
  emUso?: string | null | undefined
  disponiveis: string[]
}

const atributo = (linha: string, nome: string): string | null => {
  // Atributos HLS: NOME=valor ou NOME="valor com, vírgula" (RFC 8216, 4.2).
  const m = new RegExp(`(?:^|[:,])${nome}=("([^"]*)"|[^,]*)`).exec(linha)
  if (!m) return null
  return m[2] ?? m[1] ?? null
}

/**
 * Lê as variantes de vídeo de uma playlist mestre HLS (#EXT-X-STREAM-INF). Variantes só de áudio
 * (sem RESOLUTION) ficam de fora: escolher uma delas tiraria o vídeo da live.
 * Devolve lista vazia se o texto não for uma playlist mestre.
 */
export function lerPlaylistMestre(texto: string): VarianteLive[] {
  if (!texto.startsWith('#EXTM3U') || !texto.includes('#EXT-X-STREAM-INF')) return []
  const out: VarianteLive[] = []
  const vistos = new Set<string>()
  for (const linha of texto.split(/\r?\n/)) {
    if (!linha.startsWith('#EXT-X-STREAM-INF:')) continue
    const res = atributo(linha, 'RESOLUTION')
    const alturaTxt = res?.split('x')[1]
    const altura = alturaTxt ? Number.parseInt(alturaTxt, 10) : Number.NaN
    if (!Number.isFinite(altura) || altura <= 0) continue
    const quadros = Math.round(Number.parseFloat(atributo(linha, 'FRAME-RATE') ?? '') || 30)
    const bitrate = Number.parseInt(atributo(linha, 'BANDWIDTH') ?? '', 10) || 0
    const grupo = atributo(linha, 'VIDEO') ?? `${altura}p${quadros}`
    if (vistos.has(grupo)) continue
    vistos.add(grupo)
    out.push({ grupo, altura, quadros, bitrate })
  }
  return out
}

/** Menor primeiro: altura, depois quadros por segundo, depois bitrate (RN-093). */
const menorPrimeiro = (a: VarianteLive, b: VarianteLive) =>
  a.altura - b.altura || a.quadros - b.quadros || a.bitrate - b.bitrate

/**
 * Escolhe a variante (RN-093 a RN-095). Nunca devolve uma qualidade que a transmissão não tem:
 * - `minima`: a menor disponível;
 * - `NNNp`: a maior que não passe de NNN (com os menores quadros/bitrate nessa altura); se todas
 *   passarem, a menor disponível;
 * - `auto`: nenhuma (a plataforma decide).
 */
export function escolherVariante(variantes: readonly VarianteLive[], modo: string): VarianteLive | null {
  if (modo === 'auto' || variantes.length === 0) return null
  const ordenadas = [...variantes].sort(menorPrimeiro)
  if (modo === 'minima') return ordenadas[0] ?? null
  const limite = Number.parseInt(modo, 10)
  if (!Number.isFinite(limite)) return ordenadas[0] ?? null
  const cabem = ordenadas.filter((v) => v.altura <= limite)
  if (cabem.length === 0) return ordenadas[0] ?? null
  const maiorAltura = cabem.at(-1)!.altura
  return cabem.find((v) => v.altura === maiorAltura) ?? null
}

/** Valor que o player da plataforma guarda para a variante (modelo do catálogo de seletores). */
export function valorDaVariante(modelo: string, v: VarianteLive): string {
  return modelo.replaceAll('{grupo}', v.grupo).replaceAll('{altura}', String(v.altura))
}

/** RN-094: leituras seguidas fora da escolhida antes de aplicar de novo (anúncios passam antes disso). */
export const LEITURAS_FORA_DA_ESCOLHA = 4
/** RN-094: aplicar a qualidade de novo no máximo uma vez neste intervalo. */
export const REAPLICAR_A_CADA_MS = 10 * 60_000

/**
 * RN-094: vigia a altura do vídeo depois de conferida a qualidade, a cada leitura da live.
 * `emUso` é a altura real quando não bate com a escolhida (ex.: "360p"), para a lista mostrar a verdade;
 * `reaplicar` pede para aplicar a escolha de novo (sem ciclo: no máximo uma vez a cada 10 min).
 */
export class VigiaAltura {
  private fora = 0
  private reaplicadaEm: number | null = null

  zerar(): void {
    this.fora = 0
  }

  /** null = leitura sem vídeo tocando (carregando, pausado): nada muda. */
  ler(alvo: number, altura: number, agora: number): { emUso: string | null; reaplicar: boolean } | null {
    if (altura <= 0) return null
    if (altura === alvo) {
      this.fora = 0
      return { emUso: null, reaplicar: false }
    }
    this.fora++
    const podeReaplicar = this.reaplicadaEm === null || agora - this.reaplicadaEm >= REAPLICAR_A_CADA_MS
    const reaplicar = this.fora >= LEITURAS_FORA_DA_ESCOLHA && podeReaplicar
    if (reaplicar) {
      this.reaplicadaEm = agora
      this.fora = 0
    }
    return { emUso: `${altura}p`, reaplicar }
  }
}
