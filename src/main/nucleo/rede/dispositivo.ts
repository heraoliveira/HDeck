/**
 * RN-192: cada grupo se apresenta aos sites como um computador diferente. Tudo sai de uma semente do
 * grupo (32 hex, sorteada uma vez): o mesmo grupo é sempre o mesmo "computador"; grupos diferentes, não.
 * O que muda é o que um site lê para reconhecer o aparelho sem cookies (a "impressão digital"):
 * - versão do Windows nas client hints (10 ou 11 e a versão dele) e núcleos do processador;
 * - memória do aparelho (`navigator.deviceMemory`);
 * - a placa de vídeo (nome no WebGL e no WebGPU), que combina com o processador do grupo;
 * - a conexão que o navegador informa (`navigator.connection`: atraso e velocidade estimados);
 * - um ruído mínimo e fixo por grupo no que o site lê de volta de um desenho (canvas e WebGL) e de um
 *   áudio processado (AudioBuffer, AnalyserNode), que é onde a placa de vídeo e o processador aparecem;
 * - o fuso horário, que acompanha o lugar de saída do proxy (um IP de outro país com o relógio do Brasil
 *   denuncia o proxy).
 * A versão do navegador nunca muda: dizer ser outro Edge do que o motor é de verdade é fácil de pegar e
 * faz o Cloudflare recusar. O mesmo script roda nas páginas e nos workers delas. Nada disso roda nas páginas de verificação do Cloudflare nem no login do Google.
 */

/** Placa de vídeo como o Edge no Windows a mostra (WebGL pelo Direct3D 11, e WebGPU). */
export type PlacaVideo = {
  /** Nome curto, para a interface. */
  nome: string
  /** `UNMASKED_VENDOR_WEBGL` e `UNMASKED_RENDERER_WEBGL`. */
  fabricante: string
  renderizador: string
  /** `GPUAdapterInfo.vendor` e `.architecture`. */
  gpuFabricante: string
  gpuArquitetura: string
}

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
  video: PlacaVideo
  /** `navigator.connection`: atraso (ms, de 50 em 50) e velocidade (Mb/s, o Chromium mostra até 10). */
  conexao: { rtt: number; downlink: number }
}

type Marca = 'Intel' | 'NVIDIA' | 'AMD'
const placa = (marca: Marca, nome: string, id: string, gpuArquitetura: string): PlacaVideo => ({
  nome: nome.replace(/\((R|TM)\)/g, ''),
  fabricante: `Google Inc. (${marca})`,
  renderizador: `ANGLE (${marca}, ${nome} (0x0000${id}) Direct3D11 vs_5_0 ps_5_0, D3D11)`,
  gpuFabricante: marca.toLowerCase(),
  gpuArquitetura,
})
const GTX_1660S = placa('NVIDIA', 'NVIDIA GeForce GTX 1660 SUPER', '21C4', 'turing')
const RTX_3060 = placa('NVIDIA', 'NVIDIA GeForce RTX 3060', '2504', 'ampere')
const RX_6600 = placa('AMD', 'AMD Radeon RX 6600', '73FF', 'rdna-2')
/** Placas comuns em PCs com cada número de núcleos (um processador de 4 com uma placa de 2024 chama atenção). */
const PLACAS: Record<number, readonly PlacaVideo[]> = {
  4: [
    placa('Intel', 'Intel(R) HD Graphics 630', '5912', 'gen-9'),
    placa('NVIDIA', 'NVIDIA GeForce GTX 1050 Ti', '1C82', 'pascal'),
    placa('NVIDIA', 'NVIDIA GeForce GTX 1060 6GB', '1C03', 'pascal'),
  ],
  6: [placa('Intel', 'Intel(R) UHD Graphics 630', '3E92', 'gen-9'), GTX_1660S, RX_6600],
  8: [
    placa('Intel', 'Intel(R) UHD Graphics 620', '5917', 'gen-9'),
    placa('Intel', 'Intel(R) Iris(R) Xe Graphics', '9A49', 'gen-12lp'),
    placa('NVIDIA', 'NVIDIA GeForce GTX 1650', '1F82', 'turing'),
  ],
  12: [
    placa('Intel', 'Intel(R) UHD Graphics 630', '9BC5', 'gen-9'),
    placa('AMD', 'AMD Radeon(TM) Graphics', '1636', 'gcn-5'),
    GTX_1660S,
    RTX_3060,
  ],
  16: [placa('AMD', 'AMD Radeon(TM) Graphics', '1638', 'gcn-5'), RTX_3060, RX_6600],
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
  // Gerador à parte: os grupos que já existiam continuam com o Windows, os núcleos e a memória que tinham.
  const r2 = gerador((partes[1]! ^ partes[2]! ^ 0x5bd1e995) >>> 0)
  const placas = PLACAS[nucleos]!
  const video = placas[Math.floor(r2() * placas.length)]!
  const rtt = escolher(r2(), [
    [50, 60],
    [100, 40],
  ] as const)
  const downlink = r2() < 0.5 ? 10 : Math.round((6 + r2() * 3.9) * 20) / 20
  return { nucleos, memoriaGb, windows, versaoPlataforma, ruido, video, conexao: { rtt, downlink } }
}

/**
 * Semente para um grupo novo: sorteia de novo enquanto o computador for igual, no que dá para ver, ao de
 * outro grupo. Com muitos grupos as combinações podem acabar: aí vale a última (o ruído continua único).
 */
export function sementeDistinta(outras: readonly string[], sortear: () => string): string {
  const cara = (semente: string) => {
    const p = perfilDispositivo(semente)
    return `${p.windows}|${p.nucleos}|${p.video.renderizador}`
  }
  const usadas = new Set(outras.filter((s) => SEMENTE.test(s)).map(cara))
  let semente = sortear()
  for (let i = 0; i < 40 && usadas.has(cara(semente)); i++) semente = sortear()
  return semente
}

/** Texto curto para a interface: "Windows 11 · 8 núcleos · 8 GB · NVIDIA GeForce GTX 1650". */
export function descreverDispositivo(p: PerfilDispositivo): string {
  return `Windows ${p.windows} · ${p.nucleos} núcleos · ${p.memoriaGb} GB · ${p.video.nome}`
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
 * Script que roda no começo de cada documento (página e iframes) e de cada worker, antes de qualquer script
 * do site.
 * Só troca o que o site lê de volta; o desenho e o som que a pessoa vê e ouve não mudam. As funções
 * trocadas continuam se apresentando como nativas (`toString`, `name`, `length`).
 * O ruído só toca leituras de pelo menos 64 pixels: um jogo que lê 1 pixel para saber onde a pessoa
 * clicou (cores como identificador) não é afetado. Ele cai só onde o desenho varia (bordas de letras e
 * formas): numa área transparente ele sumiria ao virar imagem, e numa área lisa daria para ver.
 */
export function scriptDispositivo(p: PerfilDispositivo): string {
  const dominios = DOMINIOS_SEM_DISFARCE.map((d) => d.replace(/\./g, '\\.')).join('|')
  return `(() => { try {
// Pela origem: worker e iframe sem endereço próprio (blob:, about:blank) têm a do site que os criou.
// \`location\` nunca é lido num worker: ele ainda não existe quando o script entra, e o Chromium cai.
let H = ''; try { H = new URL(self.origin).hostname } catch { if (typeof window !== 'undefined') H = location.hostname }
if (/(^|\\.)(${dominios})$/.test(H)) return;
const S = ${p.ruido >>> 0}, MEM = ${p.memoriaGb}, NUC = ${p.nucleos};
const W = typeof window === 'undefined' ? self : window, R = Reflect, OD = Object.defineProperty, GD = Object.getOwnPropertyDescriptor;
const fts = Function.prototype.toString;
const falsas = new WeakMap();
const ts = { toString() { return falsas.has(this) ? falsas.get(this) : R.apply(fts, this, arguments) } }.toString;
falsas.set(ts, R.apply(fts, fts, []));
OD(Function.prototype, 'toString', { ...GD(Function.prototype, 'toString'), value: ts });
const marcar = (f, o) => { falsas.set(f, R.apply(fts, o, [])); OD(f, 'length', { value: o.length }); OD(f, 'name', { value: o.name }); return f };
const troca = (proto, nome, fazer) => { if (!proto) return; const d = GD(proto, nome); if (!d || typeof d.value !== 'function') return; OD(proto, nome, { ...d, value: marcar(fazer(d.value), d.value) }) };
const getter = (proto, nome, valor) => { if (!proto) return; const d = GD(proto, nome); if (!d || !d.get) return; const g = GD({ get [nome]() { return valor } }, nome).get; OD(proto, nome, { ...d, get: marcar(g, d.get) }) };
const h = (x) => { x = (x + 0x6d2b79f5) | 0; let t = Math.imul(x ^ (x >>> 15), x | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (t ^ (t >>> 14)) >>> 0 };
const sujar = (d, w, hh) => { const n = w * hh; if (!(n >= 64) || !d || d.length < n * 4) return; const k = Math.min(16, 6 + (n >>> 14)); const usados = new Set(); let falhas = 0;
for (let i = 0; i < k; i++) { let p = h(S ^ Math.imul(w, 73856093) ^ Math.imul(hh, 19349663) ^ Math.imul(i + 1, 83492791)) % n, pular = h(S ^ Math.imul(i + 1, 40503)) % 48, alvo = -1;
for (let j = Math.min(n, 65536); j > 0; j--, p = (p + 1) % n) { const c = p * 4, a = d[c + 3]; if (p === 0 || a < 2 || usados.has(p)) continue;
if (d[c] === d[c - 4] && d[c + 1] === d[c - 3] && d[c + 2] === d[c - 2] && a === d[c - 1]) continue;
alvo = p; if (pular-- <= 0) break }
if (alvo < 0) { if (++falhas > 2) return; continue } usados.add(alvo); const q = alvo * 4 + (d[alvo * 4 + 3] === 255 ? h(S + i) % 3 : 3); d[q] = d[q] ^ 1 } };
for (const N of [W.Navigator, W.WorkerNavigator]) { getter(N && N.prototype, 'deviceMemory', MEM); getter(N && N.prototype, 'hardwareConcurrency', NUC) }
const NI = W.NetworkInformation && NetworkInformation.prototype;
getter(NI, 'rtt', ${p.conexao.rtt}); getter(NI, 'downlink', ${p.conexao.downlink}); getter(NI, 'effectiveType', '4g');
const GI = W.GPUAdapterInfo && GPUAdapterInfo.prototype;
getter(GI, 'vendor', ${JSON.stringify(p.video.gpuFabricante)}); getter(GI, 'architecture', ${JSON.stringify(p.video.gpuArquitetura)});
const C2 = W.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype;
const O2 = W.OffscreenCanvasRenderingContext2D && OffscreenCanvasRenderingContext2D.prototype;
const gid = C2 && C2.getImageData, gidO = O2 && O2.getImageData;
for (const P of [C2, O2])
  troca(P, 'getImageData', (o) => ({ getImageData(...a) { const r = R.apply(o, this, a); try { sujar(r.data, r.width, r.height) } catch {} return r } }).getImageData);
const copia = (c) => { const w = c.width, hh = c.height; if (!(w * hh >= 64) || w * hh > 16777216 || !gid) return c; const d = document.createElement('canvas'); d.width = w; d.height = hh; const x = d.getContext('2d'); x.drawImage(c, 0, 0); const img = R.apply(gid, x, [0, 0, w, hh]); sujar(img.data, w, hh); x.putImageData(img, 0, 0); return d };
const HC = W.HTMLCanvasElement && HTMLCanvasElement.prototype;
troca(HC, 'toDataURL', (o) => ({ toDataURL(...a) { let alvo = this; try { alvo = copia(this) } catch { alvo = this } return R.apply(o, alvo, a) } }).toDataURL);
troca(HC, 'toBlob', (o) => ({ toBlob(...a) { let alvo = this; try { alvo = copia(this) } catch { alvo = this } return R.apply(o, alvo, a) } }).toBlob);
const copiaO = (c) => { const w = c.width, hh = c.height; if (!(w * hh >= 64) || w * hh > 16777216 || !gidO) return c; const d = new OffscreenCanvas(w, hh); const x = d.getContext('2d'); x.drawImage(c, 0, 0); const img = R.apply(gidO, x, [0, 0, w, hh]); sujar(img.data, w, hh); x.putImageData(img, 0, 0); return d };
troca(W.OffscreenCanvas && OffscreenCanvas.prototype, 'convertToBlob', (o) => ({ convertToBlob(...a) { let alvo = this; try { alvo = copiaO(this) } catch { alvo = this } return R.apply(o, alvo, a) } }).convertToBlob);
const VID = { 37445: ${JSON.stringify(p.video.fabricante)}, 37446: ${JSON.stringify(p.video.renderizador)} };
for (const G of [W.WebGLRenderingContext, W.WebGL2RenderingContext]) {
  // Só troca o nome que o navegador ia mostrar mesmo (sem a extensão, continua null).
  troca(G && G.prototype, 'getParameter', (o) => ({ getParameter(...a) { const r = R.apply(o, this, a); return typeof r === 'string' && VID[a[0]] ? VID[a[0]] : r } }).getParameter);
  troca(G && G.prototype, 'readPixels', (o) => ({ readPixels(...a) { const r = R.apply(o, this, a); try { const px = a[6]; if (px instanceof Uint8Array || px instanceof Uint8ClampedArray) sujar(px, a[2], a[3]) } catch {} return r } }).readPixels);
}
const AB = W.AudioBuffer && AudioBuffer.prototype;
const vistos = new WeakSet();
// Volume mudado em no máximo 0,002% (um valor nas amostras pares, outro nas ímpares): inaudível, mas toda
// conta feita sobre o áudio dá outro número.
const GANHO = [S, h(S)].map((x) => 1 + (x / 4294967296 - 0.5) * 4e-5);
troca(AB, 'getChannelData', (o) => ({ getChannelData(...a) { const r = R.apply(o, this, a); try { if (r && r.length > 0 && !vistos.has(r)) { vistos.add(r); const n = Math.min(r.length, 1048576); for (let i = 0; i < n; i++) r[i] *= GANHO[i & 1] } } catch {} return r } }).getChannelData);
troca(AB, 'copyFromChannel', (o) => ({ copyFromChannel(...a) { try { this.getChannelData(a[1] | 0) } catch {} return R.apply(o, this, a) } }).copyFromChannel);
const AN = W.AnalyserNode && AnalyserNode.prototype;
troca(AN, 'getFloatFrequencyData', (o) => ({ getFloatFrequencyData(...a) { const r = R.apply(o, this, a); try { const d = a[0]; if (d && d.length) for (let i = 0; i < 6; i++) { const p = h(S ^ (i * 977)) % d.length; d[p] = d[p] + ((h(S + i) % 3) - 1) * 1e-4 } } catch {} return r } }).getFloatFrequencyData);
} catch {} })()`
}

/**
 * A lista de marcas das client hints como o Chromium a monta: a marca falsa ("Not/A)Brand"), a versão dela e
 * a ordem saem da versão do navegador. Uma lista fixa não bateria com a versão e marcaria todos os grupos.
 * A mesma conta está no motor das contas (Apoio.cs).
 */
export function marcasDoNavegador(marca: string, versao: string): { brand: string; version: string }[] {
  const maior = Number(versao.split('.')[0]) || 0
  const sinais = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_']
  const falsa = `Not${sinais[maior % 11]}A${sinais[(maior + 1) % 11]}Brand`
  const versaoFalsa = ['8', '99', '24'][maior % 3]!
  const ordem = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ][maior % 6]!
  const lista: { brand: string; version: string }[] = []
  lista[ordem[0]!] = { brand: falsa, version: versao.includes('.') ? `${versaoFalsa}.0.0.0` : versaoFalsa }
  lista[ordem[1]!] = { brand: 'Chromium', version: versao }
  lista[ordem[2]!] = { brand: marca, version: versao }
  return lista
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
  return {
    brands: marcasDoNavegador(marca, maior),
    fullVersionList: marcasDoNavegador(marca, versaoCompleta),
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
