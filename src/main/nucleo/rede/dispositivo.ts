/**
 * RN-192: cada grupo se apresenta aos sites como um computador diferente. Tudo sai de uma semente do
 * grupo (32 hex, sorteada uma vez): o mesmo grupo é sempre o mesmo "computador"; grupos diferentes, não.
 * O que muda é o que um site lê para reconhecer o aparelho sem cookies (a "impressão digital"):
 * - versão do Windows nas client hints (10 ou 11 e a versão dele) e núcleos do processador;
 * - memória do aparelho (`navigator.deviceMemory`);
 * - um ruído mínimo e fixo por grupo no que o site lê de volta de um desenho (canvas e WebGL) e de um
 *   áudio processado (AudioBuffer, AnalyserNode), que é onde a placa de vídeo e o processador aparecem;
 * - o fuso horário, que acompanha o lugar de saída do proxy (um IP de outro país com o relógio do Brasil
 *   denuncia o proxy).
 * A versão do navegador nunca muda: dizer ser outro Edge do que o motor é de verdade é fácil de pegar e
 * faz o Cloudflare recusar. Nada disso roda nas páginas de verificação do Cloudflare nem no login do Google.
 */

export type PerfilDispositivo = {
  /** `navigator.hardwareConcurrency`. */
  nucleos: number
  /** `navigator.deviceMemory` (o Chromium só mostra 0,25 a 8). */
  memoriaGb: number
  windows: 10 | 11
  /** `Sec-CH-UA-Platform-Version` (Windows 10 = 10.0.0; Windows 11 = 13.0.0 ou mais). */
  versaoPlataforma: string
  /** Semente do ruído (32 bits). */
  ruido: number
}

const SEMENTE = /^[0-9a-f]{32}$/

/** Gera 32 hex a partir de um id aleatório (UUID ou outro texto com hex suficiente). */
export function novaSemente(aleatorio: string): string {
  const hex = aleatorio.toLowerCase().replace(/[^0-9a-f]/g, '')
  if (hex.length < 32) throw new Error('aleatório curto demais para a semente do dispositivo')
  return hex.slice(0, 32)
}

/** Número pseudoaleatório determinístico (mulberry32). */
function gerador(semente: number): () => number {
  let a = semente >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function escolher<T>(r: number, opcoes: readonly (readonly [T, number])[]): T {
  const total = opcoes.reduce((s, [, p]) => s + p, 0)
  let x = r * total
  for (const [v, p] of opcoes) {
    if (x < p) return v
    x -= p
  }
  return opcoes[opcoes.length - 1]![0]
}

/** O "computador" de um grupo. Sempre o mesmo para a mesma semente. */
export function perfilDispositivo(semente: string): PerfilDispositivo {
  if (!SEMENTE.test(semente)) throw new Error('semente do dispositivo inválida')
  const partes = [0, 8, 16, 24].map((i) => Number.parseInt(semente.slice(i, i + 8), 16))
  const r = gerador((partes[0]! ^ partes[2]!) >>> 0)
  // Proporções parecidas com as dos PCs com Windows de hoje.
  const nucleos = escolher(r(), [
    [4, 15],
    [6, 15],
    [8, 32],
    [12, 20],
    [16, 18],
  ] as const)
  const memoriaGb = escolher(r(), [
    [4, 25],
    [8, 75],
  ] as const)
  const windows = escolher(r(), [
    [10, 30],
    [11, 70],
  ] as const)
  const versaoPlataforma =
    windows === 10
      ? '10.0.0'
      : escolher(r(), [
          ['14.0.0', 15],
          ['15.0.0', 40],
          ['19.0.0', 45],
        ] as const)
  const ruido = (partes[1]! ^ partes[3]!) >>> 0 || 1
  return { nucleos, memoriaGb, windows, versaoPlataforma, ruido }
}

/** Texto curto para a interface: "Windows 11 · 8 núcleos · 8 GB". */
export function descreverDispositivo(p: PerfilDispositivo): string {
  return `Windows ${p.windows} · ${p.nucleos} núcleos · ${p.memoriaGb} GB`
}

/**
 * Sites em que nada é mexido: a verificação "sou humano" do Cloudflare (ADR 0014: ela recusava navegador
 * diferente do Edge comum) e o login do Google (RN-154).
 */
export const DOMINIOS_SEM_DISFARCE = [
  'challenges.cloudflare.com',
  'accounts.google.com',
  'accounts.youtube.com',
  'myaccount.google.com',
] as const

/**
 * Script que roda no começo de cada documento (página e iframes), antes de qualquer script do site.
 * Só troca o que o site lê de volta; o desenho e o som que a pessoa vê e ouve não mudam. As funções
 * trocadas continuam se apresentando como nativas (`toString`, `name`, `length`).
 * O ruído só toca leituras de pelo menos 64 pixels: um jogo que lê 1 pixel para saber onde a pessoa
 * clicou (cores como identificador) não é afetado.
 */
export function scriptDispositivo(p: PerfilDispositivo): string {
  const dominios = DOMINIOS_SEM_DISFARCE.map((d) => d.replace(/\./g, '\\.')).join('|')
  return `(() => { try {
const H = location.hostname;
if (/(^|\\.)(${dominios})$/.test(H)) return;
const S = ${p.ruido >>> 0}, MEM = ${p.memoriaGb}, NUC = ${p.nucleos};
const W = window, R = Reflect, OD = Object.defineProperty, GD = Object.getOwnPropertyDescriptor;
const fts = Function.prototype.toString;
const falsas = new WeakMap();
const ts = { toString() { return falsas.has(this) ? falsas.get(this) : R.apply(fts, this, arguments) } }.toString;
falsas.set(ts, R.apply(fts, fts, []));
OD(Function.prototype, 'toString', { ...GD(Function.prototype, 'toString'), value: ts });
const marcar = (f, o) => { falsas.set(f, R.apply(fts, o, [])); OD(f, 'length', { value: o.length }); OD(f, 'name', { value: o.name }); return f };
const troca = (proto, nome, fazer) => { if (!proto) return; const d = GD(proto, nome); if (!d || typeof d.value !== 'function') return; OD(proto, nome, { ...d, value: marcar(fazer(d.value), d.value) }) };
const getter = (proto, nome, valor) => { if (!proto) return; const d = GD(proto, nome); if (!d || !d.get) return; const g = GD({ get [nome]() { return valor } }, nome).get; OD(proto, nome, { ...d, get: marcar(g, d.get) }) };
const h = (x) => { x = (x + 0x6d2b79f5) | 0; let t = Math.imul(x ^ (x >>> 15), x | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (t ^ (t >>> 14)) >>> 0 };
const sujar = (d, w, hh) => { const n = w * hh; if (!(n >= 64) || !d || d.length < n * 4) return; const k = Math.min(12, 2 + (n >>> 14)); for (let i = 0; i < k; i++) { const p = h(S ^ Math.imul(w, 73856093) ^ Math.imul(hh, 19349663) ^ Math.imul(i + 1, 83492791)) % n; const c = p * 4 + (h(S + i) % 3); d[c] = d[c] ^ 1 } };
getter(W.Navigator && Navigator.prototype, 'deviceMemory', MEM);
getter(W.Navigator && Navigator.prototype, 'hardwareConcurrency', NUC);
const C2 = W.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype;
const gid = C2 && C2.getImageData;
for (const P of [C2, W.OffscreenCanvasRenderingContext2D && OffscreenCanvasRenderingContext2D.prototype])
  troca(P, 'getImageData', (o) => ({ getImageData(...a) { const r = R.apply(o, this, a); try { sujar(r.data, r.width, r.height) } catch {} return r } }).getImageData);
const copia = (c) => { const w = c.width, hh = c.height; if (!(w * hh >= 64) || w * hh > 16777216 || !gid) return c; const d = document.createElement('canvas'); d.width = w; d.height = hh; const x = d.getContext('2d'); x.drawImage(c, 0, 0); const img = R.apply(gid, x, [0, 0, w, hh]); sujar(img.data, w, hh); x.putImageData(img, 0, 0); return d };
const HC = W.HTMLCanvasElement && HTMLCanvasElement.prototype;
troca(HC, 'toDataURL', (o) => ({ toDataURL(...a) { let alvo = this; try { alvo = copia(this) } catch { alvo = this } return R.apply(o, alvo, a) } }).toDataURL);
troca(HC, 'toBlob', (o) => ({ toBlob(...a) { let alvo = this; try { alvo = copia(this) } catch { alvo = this } return R.apply(o, alvo, a) } }).toBlob);
for (const G of [W.WebGLRenderingContext, W.WebGL2RenderingContext])
  troca(G && G.prototype, 'readPixels', (o) => ({ readPixels(...a) { const r = R.apply(o, this, a); try { const px = a[6]; if (px instanceof Uint8Array || px instanceof Uint8ClampedArray) sujar(px, a[2], a[3]) } catch {} return r } }).readPixels);
const AB = W.AudioBuffer && AudioBuffer.prototype;
const vistos = new WeakSet();
troca(AB, 'getChannelData', (o) => ({ getChannelData(...a) { const r = R.apply(o, this, a); try { if (r && r.length > 0 && !vistos.has(r)) { vistos.add(r); for (let i = 0; i < 8; i++) { const p = h(S ^ Math.imul(i + 7, 0x9e3779b1)) % r.length; r[p] = r[p] + (h(S + i) & 1 ? 1e-7 : -1e-7) } } } catch {} return r } }).getChannelData);
troca(AB, 'copyFromChannel', (o) => ({ copyFromChannel(...a) { try { this.getChannelData(a[1] | 0) } catch {} return R.apply(o, this, a) } }).copyFromChannel);
const AN = W.AnalyserNode && AnalyserNode.prototype;
troca(AN, 'getFloatFrequencyData', (o) => ({ getFloatFrequencyData(...a) { const r = R.apply(o, this, a); try { const d = a[0]; if (d && d.length) for (let i = 0; i < 6; i++) { const p = h(S ^ (i * 977)) % d.length; d[p] = d[p] + ((h(S + i) % 3) - 1) * 1e-4 } } catch {} return r } }).getFloatFrequencyData);
} catch {} })()`
}

/**
 * RN-192: o que o navegador manda nas client hints (`Sec-CH-UA-*`) e em `navigator.userAgentData`.
 * A versão do navegador é a real; muda só a versão do Windows do grupo.
 */
export function metadadosDoAgente(
  marca: 'Microsoft Edge' | 'Google Chrome',
  versaoCompleta: string,
  p: PerfilDispositivo,
): Record<string, unknown> {
  const maior = versaoCompleta.split('.')[0] ?? versaoCompleta
  const marcas = (v: string) => [
    { brand: marca, version: v },
    { brand: 'Chromium', version: v },
    { brand: 'Not.A/Brand', version: v === maior ? '24' : '24.0.0.0' },
  ]
  return {
    brands: marcas(maior),
    fullVersionList: marcas(versaoCompleta),
    fullVersion: versaoCompleta,
    platform: 'Windows',
    platformVersion: p.versaoPlataforma,
    architecture: 'x86',
    model: '',
    mobile: false,
    bitness: '64',
    wow64: false,
  }
}
