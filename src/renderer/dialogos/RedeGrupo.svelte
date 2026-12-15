<script lang="ts">
import { type ChaveTexto, t } from '@shared/i18n/index.ts'
import type { SaidaRede, TipoProxy } from '@shared/tipos/dominio.ts'
import { lerTextoProxy } from '@shared/util/proxy.ts'
import Modal from '../componentes/Modal.svelte'
import { tentar } from '../estado/api.ts'
import { loja, mensagem } from '../estado/loja.svelte.ts'

/**
 * RN-190 a RN-192: rede do grupo (proxy) e o "computador" que o grupo mostra aos sites.
 * A senha guardada nunca volta para a tela: em branco = mantém a guardada.
 */
let { grupoId, aoFechar }: { grupoId: string; aoFechar: () => void } = $props()
const g = $derived(loja.snap?.grupos.find((x) => x.id === grupoId))
const atual = $derived(g?.rede.proxy ?? null)

let tipo: TipoProxy = $state('socks5')
let host = $state('')
let porta = $state('')
let usuario = $state('')
let senha = $state('')
let colar = $state('')
let ocupado = $state(false)
let resultado: { ok: boolean; texto: string } | null = $state(null)
let dispositivo: string | null = $state(null)
type Placa = { nome: string; ip: string | null; wifi: boolean; ssid: string | null }
let placas: Placa[] = $state([])
let placaEscolhida = $state('')
let resultadoPlaca: { ok: boolean; texto: string } | null = $state(null)

async function lerPlacas() {
  placas = (await tentar<'grupos.placas', Placa[]>('grupos.placas', {})) ?? []
}
let placaSalva: string | null | undefined
$effect(() => {
  // Só quando a placa guardada muda (o estado chega a cada poucos segundos e não pode desfazer a escolha).
  const salva = g?.rede.placa ?? null
  if (salva === placaSalva) return
  placaSalva = salva
  placaEscolhida = salva ?? ''
  void lerPlacas()
})

const placaAtual = $derived(placas.find((p) => p.nome === placaEscolhida))
/** RN-194: placa Wi-Fi escolhida: o grupo escolhe a rede e o HDeck conecta (a placa não vale sozinha). */
const ehWifi = $derived(
  !!placaEscolhida && (placaAtual?.wifi ?? (g?.rede.placa === placaEscolhida && !!g?.rede.wifi)),
)

type Seguranca = 'aberta' | 'wpa' | 'wpa2' | 'wpa3'
type RedeWifi = { ssid: string; sinal: number; seguranca: Seguranca }
let redesWifi = $state<RedeWifi[] | null>(null)
let ssidEscolhido = $state('')
let senhaWifi = $state('')
let procurando = $state(false)
const redeEscolhida = $derived(redesWifi?.find((r) => r.ssid === ssidEscolhido))
/** O HDeck já guardou a senha desta rede (o grupo já está nela). */
const senhaGuardada = $derived(!!ssidEscolhido && g?.rede.wifi === ssidEscolhido)

const ERROS_WIFI: Record<string, ChaveTexto> = {
  localizacao: 'rede.wifiErroLocalizacao',
  senha: 'rede.wifiErroSenha',
  naoConectou: 'rede.wifiErroNaoConectou',
  semEndereco: 'rede.wifiErroSemEndereco',
  isolar: 'rede.wifiErroIsolar',
  cancelado: 'rede.wifiErroCancelado',
  semWifi: 'rede.wifiErroSemWifi',
  wifiDesconectado: 'rede.wifiDesconectado',
  wifiDesconhecido: 'rede.wifiDesconhecido',
}

async function procurarRedes() {
  if (!placaEscolhida) return
  procurando = true
  resultadoPlaca = null
  const r = await tentar<'grupos.wifiRedes', { ok: boolean; erro?: string; redes: RedeWifi[] }>(
    'grupos.wifiRedes',
    { placa: placaEscolhida },
  )
  procurando = false
  redesWifi = r?.redes ?? []
  if (r && !r.ok)
    resultadoPlaca = { ok: false, texto: t(ERROS_WIFI[r.erro ?? ''] ?? 'rede.wifiErroNaoConectou') }
  if (!ssidEscolhido || !redesWifi.some((x) => x.ssid === ssidEscolhido))
    ssidEscolhido = g?.rede.wifi ?? placaAtual?.ssid ?? redesWifi[0]?.ssid ?? ''
}

function aoEscolherPlaca() {
  resultadoPlaca = null
  if (ehWifi) {
    // Wi-Fi: espera a rede ser escolhida.
    ssidEscolhido = g?.rede.placa === placaEscolhida ? (g?.rede.wifi ?? '') : ''
    void procurarRedes()
  } else void trocarPlaca()
}

/** RN-193: a placa escolhida vale na hora (as contas do grupo abrem de novo por ela). */
async function trocarPlaca(wifi?: { ssid: string; senha: string | null; seguranca?: Seguranca }) {
  ocupado = true
  resultadoPlaca = wifi ? { ok: true, texto: t('rede.wifiConectando') } : null
  const r = await tentar<'grupos.placaDefinir', RespTeste>('grupos.placaDefinir', {
    id: grupoId,
    placa: placaEscolhida || null,
    ...(wifi ? { wifi } : {}),
  })
  ocupado = false
  if (r?.erro === 'isolar' && r.itens?.length) {
    resultadoPlaca = { ok: false, texto: t('rede.wifiErroIsolarItens', { itens: r.itens.join(', ') }) }
  } else if (r?.erro === 'wifiOcupada') {
    resultadoPlaca = { ok: false, texto: t('rede.wifiOcupada', { grupo: r.detalhe ?? '' }) }
  } else if (r && !r.ok && r.erro && ERROS_WIFI[r.erro]) {
    resultadoPlaca = { ok: false, texto: t(ERROS_WIFI[r.erro]!) }
    if (!wifi) placaEscolhida = g?.rede.placa ?? ''
  } else if (r?.saida) {
    resultadoPlaca = {
      ok: true,
      texto: `${wifi ? `${t('rede.wifiConectado')}. ` : ''}${textoSaida(r.saida)}`,
    }
    senhaWifi = ''
  } else if (placaEscolhida && r?.ok)
    resultadoPlaca = { ok: false, texto: `${t('rede.placaSemRede')}${r?.detalhe ? ` (${r.detalhe})` : ''}` }
  void lerPlacas()
}

function conectarWifi() {
  if (!ssidEscolhido) return
  void trocarPlaca({
    ssid: ssidEscolhido,
    // Em branco com a senha já guardada = usa a guardada.
    senha: senhaWifi || !senhaGuardada ? senhaWifi : null,
    ...(redeEscolhida ? { seguranca: redeEscolhida.seguranca } : {}),
  })
}

$effect(() => {
  // Abriu com o grupo já num Wi-Fi: mostra as redes.
  if (ehWifi && redesWifi === null && !procurando) {
    ssidEscolhido = g?.rede.wifi ?? ''
    void procurarRedes()
  }
})

$effect(() => {
  // Preenche com o proxy guardado ao abrir (uma vez).
  const p = atual
  if (p && !host) {
    tipo = p.tipo
    host = p.host
    porta = String(p.porta)
    usuario = p.usuario
  }
})
$effect(() => {
  void tentar<'grupos.dispositivo', string | null>('grupos.dispositivo', { id: grupoId }).then((d) => {
    dispositivo = d
  })
})

const ERROS: Record<string, ChaveTexto> = {
  vazio: 'rede.erroVazio',
  formato: 'rede.erroFormato',
  porta: 'rede.erroPorta',
  host: 'rede.erroHost',
  tipo: 'rede.erroTipo',
  teste: 'rede.erroTeste',
  grupo: 'rede.erroFormato',
}

/** Colar "host:porta:usuário:senha", "socks5://u:s@host:porta" etc. preenche os campos. */
function aoColar() {
  const r = lerTextoProxy(colar, tipo)
  if (!r.ok) {
    resultado = { ok: false, texto: t(ERROS[r.erro] ?? 'rede.erroFormato') }
    return
  }
  tipo = r.valor.tipo
  host = r.valor.host
  porta = String(r.valor.porta)
  usuario = r.valor.usuario
  senha = r.valor.senha
  colar = ''
  resultado = null
}

function entrada() {
  return {
    tipo,
    host: host.trim(),
    porta: Number(porta),
    usuario: usuario.trim(),
    // Em branco com senha guardada = mantém a guardada.
    senha: senha || !atual?.temSenha ? senha : null,
  }
}

const valido = $derived(
  host.trim().length > 0 && Number.isInteger(Number(porta)) && Number(porta) >= 1 && Number(porta) <= 65535,
)

function textoSaida(s: Partial<Omit<SaidaRede, 'em'>> | null): string {
  if (!s?.ip) return ''
  const lugar = [s.cidade, s.pais].filter(Boolean).join(' · ')
  let txt = t('rede.saida', { ip: s.ip, lugar: lugar || '?', fuso: s.fuso || '?' })
  if (s.operadora) txt += ` · ${s.operadora}`
  // Proxy que muda de IP a cada conexão: o jogo vê a conta pulando de lugar e derruba o login.
  if (s.rotativo) txt += `. ${t('rede.rotativo')}`
  return txt
}

type Falha = { em: number; alvo: string; erro: string }
let falhas: Falha[] | null = $state(null)
async function verFalhas() {
  falhas = (await tentar<'grupos.redeFalhas', Falha[]>('grupos.redeFalhas', { id: grupoId })) ?? []
}

type RespTeste = {
  ok: boolean
  erro?: string
  detalhe?: string
  itens?: string[]
  saida?: Omit<SaidaRede, 'em'>
}

async function testar() {
  ocupado = true
  resultado = null
  const r = await tentar<'grupos.proxyTestar', RespTeste>('grupos.proxyTestar', {
    id: grupoId,
    proxy: entrada(),
  })
  ocupado = false
  if (r?.ok && r.saida) resultado = { ok: true, texto: textoSaida(r.saida) }
  else
    resultado = {
      ok: false,
      texto: `${t(ERROS[r?.erro ?? 'teste'] ?? 'rede.erroTeste')}${r?.detalhe ? ` (${r.detalhe})` : ''}`,
    }
}

async function salvar() {
  ocupado = true
  resultado = null
  const r = await tentar<'grupos.proxySalvar', RespTeste & { saida?: SaidaRede | null }>(
    'grupos.proxySalvar',
    {
      id: grupoId,
      proxy: entrada(),
    },
  )
  ocupado = false
  if (!r?.ok) {
    resultado = { ok: false, texto: t(ERROS[r?.erro ?? 'formato'] ?? 'rede.erroFormato') }
    return
  }
  senha = ''
  if (r.saida) {
    mensagem('ok', t('rede.salvo'))
    resultado = { ok: true, texto: textoSaida(r.saida) }
  } else {
    mensagem('aviso', t('rede.salvoSemTeste'))
    resultado = { ok: false, texto: `${t('rede.salvoSemTeste')}${r.detalhe ? ` (${r.detalhe})` : ''}` }
  }
}

async function remover() {
  ocupado = true
  await tentar('grupos.proxyRemover', { id: grupoId })
  ocupado = false
  host = ''
  porta = ''
  usuario = ''
  senha = ''
  resultado = null
  mensagem('ok', t('rede.removido'))
}
</script>

{#if g}
  <Modal titulo={t('rede.titulo', { grupo: g.nome })} {aoFechar} largura={520}>
    <div class="form">
      <p class="pequeno muted">{t('rede.explica')}</p>
      <div class="estado" class:com-proxy={!!atual}>
        {#if atual}
          <strong>{t('rede.usando', { tipo: atual.tipo === 'socks5' ? 'SOCKS5' : 'HTTP', host: atual.host, porta: atual.porta })}</strong>
          {#if g.rede.saida}<span class="pequeno">{textoSaida(g.rede.saida)}</span>{/if}
        {:else}
          <strong>{t('rede.direta')}</strong>
        {/if}
      </div>

      <strong>{t('rede.placaTitulo')}</strong>
      <p class="pequeno muted">{t('rede.placaExplica')}</p>
      <div class="linha">
        <select class="campo cresce" bind:value={placaEscolhida} disabled={ocupado} onchange={aoEscolherPlaca}>
          <option value="">{t('rede.placaPadrao')}</option>
          {#each placas as p (p.nome)}
            <option value={p.nome}>{p.nome}{p.ssid ? ` (Wi-Fi “${p.ssid}”)` : p.wifi ? ' (Wi-Fi)' : ''} · {p.ip ?? t('rede.placaDesconectada')}</option>
          {/each}
          {#if placaEscolhida && !placas.some((p) => p.nome === placaEscolhida)}
            <option value={placaEscolhida}>{placaEscolhida} · {t('rede.placaDesconectada')}</option>
          {/if}
        </select>
        <button class="botao" type="button" disabled={ocupado} onclick={lerPlacas}>{t('rede.placaAtualizar')}</button>
      </div>
      {#if ehWifi}
        <div class="wifi">
          <strong class="pequeno">{t('rede.wifiRede')}</strong>
          <p class="pequeno muted">{t('rede.wifiExplica')}</p>
          <div class="linha">
            <select class="campo cresce" bind:value={ssidEscolhido} disabled={ocupado || procurando}>
              {#if !redesWifi?.length}
                <option value={ssidEscolhido}>{procurando ? t('rede.wifiProcurando') : ssidEscolhido || t('rede.wifiEscolha')}</option>
              {/if}
              {#each redesWifi ?? [] as r (r.ssid)}
                <option value={r.ssid}>{r.ssid} · {r.sinal}%{r.seguranca === 'aberta' ? ` · ${t('rede.wifiAberta')}` : ''}</option>
              {/each}
            </select>
            <button class="botao" type="button" disabled={ocupado || procurando} onclick={procurarRedes}>{t('rede.wifiProcurar')}</button>
          </div>
          {#if redesWifi && !redesWifi.length && !procurando}<p class="pequeno muted">{t('rede.wifiNenhuma')}</p>{/if}
          {#if redeEscolhida?.seguranca !== 'aberta'}
            <label>
              {t('rede.wifiSenha')}
              <input class="campo" type="password" bind:value={senhaWifi} autocomplete="new-password" placeholder={senhaGuardada ? t('rede.wifiSenhaGuardada') : ''} />
            </label>
          {/if}
          <div class="linha">
            <button class="botao primario" type="button" disabled={ocupado || !ssidEscolhido || (!senhaWifi && !senhaGuardada && redeEscolhida?.seguranca !== 'aberta')} onclick={conectarWifi}>{t('rede.wifiConectar')}</button>
          </div>
        </div>
      {/if}
      {#if g.rede.placa && g.rede.wifi}
        <div class="estado com-proxy pequeno">{t('rede.wifiPreso', { placa: g.rede.placa, rede: g.rede.wifi })}</div>
      {/if}
      {#if resultadoPlaca}<div class="resultado" class:ok={resultadoPlaca.ok}>{resultadoPlaca.texto}</div>{/if}

      <div class="sep"></div>
      <strong>{t('rede.proxyTitulo')}</strong>
      <label>
        {t('rede.colar')}
        <div class="linha">
          <input class="campo cresce" bind:value={colar} placeholder="host:porta:usuário:senha" autocomplete="off" spellcheck="false" onkeydown={(e) => e.key === 'Enter' && aoColar()} />
          <button class="botao" type="button" disabled={!colar.trim()} onclick={aoColar}>{t('rede.preencher')}</button>
        </div>
      </label>

      <div class="grade">
        <label>
          {t('rede.tipo')}
          <select class="campo" bind:value={tipo}>
            <option value="socks5">SOCKS5</option>
            <option value="http">HTTP</option>
          </select>
        </label>
        <label class="largo">{t('rede.host')}<input class="campo" bind:value={host} autocomplete="off" spellcheck="false" /></label>
        <label>{t('rede.porta')}<input class="campo" bind:value={porta} inputmode="numeric" autocomplete="off" /></label>
        <label class="largo">{t('rede.usuario')}<input class="campo" bind:value={usuario} autocomplete="off" spellcheck="false" /></label>
        <label class="largo">
          {t('rede.senha')}
          <input class="campo" type="password" bind:value={senha} autocomplete="new-password" placeholder={atual?.temSenha ? t('rede.senhaGuardada') : ''} />
        </label>
      </div>

      {#if resultado}<div class="resultado" class:ok={resultado.ok}>{resultado.texto}</div>{/if}

      <div class="linha">
        <button class="botao primario" type="button" disabled={!valido || ocupado} onclick={salvar}>{t('comum.salvar')}</button>
        <button class="botao" type="button" disabled={!valido || ocupado} onclick={testar}>{t('comum.testar')}</button>
        {#if atual}<button class="botao perigo" type="button" disabled={ocupado} onclick={remover}>{t('rede.remover')}</button>{/if}
      </div>
      <p class="pequeno muted">{t('rede.bloqueio')}</p>

      <div class="sep"></div>
      <div class="linha">
        <strong class="cresce">{t('rede.falhasTitulo')}</strong>
        <button class="botao" type="button" onclick={verFalhas}>{t('rede.falhasVer')}</button>
      </div>
      {#if falhas}
        {#if falhas.length === 0}
          <p class="pequeno muted">{t('rede.falhasNenhuma')}</p>
        {:else}
          <div class="falhas pequeno">
            {#each falhas as f (f.em + f.alvo)}
              <div>{new Date(f.em).toLocaleTimeString()} · {f.alvo} · {f.erro}</div>
            {/each}
          </div>
        {/if}
      {/if}

      <div class="sep"></div>
      <strong>{t('rede.dispositivoTitulo')}</strong>
      <p class="pequeno muted">{t('rede.dispositivoExplica')}</p>
      {#if dispositivo}<div class="estado">{dispositivo}{#if atual && g.rede.saida?.fuso} · {g.rede.saida.fuso}{/if}</div>{/if}
    </div>
  </Modal>
{/if}

<style>
  .form {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--t12);
    color: var(--texto-2);
  }
  .grade {
    display: grid;
    grid-template-columns: 1fr 2fr 1fr;
    gap: 8px;
  }
  .grade .largo {
    grid-column: span 2;
  }
  .estado {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 10px;
    border-radius: var(--raio-s);
    background: var(--fundo-app);
  }
  .estado.com-proxy {
    border-left: 3px solid var(--ok);
  }
  .resultado {
    padding: 8px 10px;
    border-radius: var(--raio-s);
    background: color-mix(in srgb, var(--perigo) 15%, transparent);
    font-size: var(--t12);
    user-select: text;
  }
  .resultado.ok {
    background: color-mix(in srgb, var(--ok) 15%, transparent);
  }
  .sep {
    height: 1px;
    background: var(--borda);
    margin: 4px 0;
  }
  .cresce {
    flex: 1;
  }
  .wifi {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border-radius: var(--raio-s);
    border: 1px solid var(--borda);
  }
  .falhas {
    max-height: 140px;
    overflow: auto;
    user-select: text;
    font-family: var(--fonte-mono, monospace);
  }
</style>
