<script lang="ts">
import { t } from '@shared/i18n/index.ts'
import Modal from '../componentes/Modal.svelte'
import { tentar } from '../estado/api.ts'
import { loja, mensagem } from '../estado/loja.svelte.ts'

/** RN-195: as automações de uma conta (por enquanto, a rotina diária da PokeAFK). */
let { contaId, aoFechar }: { contaId: string; aoFechar: () => void } = $props()
const conta = $derived(loja.snap?.contas.find((c) => c.id === contaId))

type Pokeafk = {
  ligada: boolean
  horario: string
  principal: string
  ultimoDia: string
  ultimo: { em: number; ok: boolean; resumo: string } | null
}
type Leitura = { pokeafk: Pokeafk; rodando: { etapa: string; desde: number } | null }

let dados: Leitura | null = $state(null)
let principal = $state('')
let horario = $state('00:10')
let temLogin = $state(true)

async function ler() {
  const r = await tentar<'automacoes.ler', Leitura>('automacoes.ler', { id: contaId })
  if (!r) return
  const primeira = dados === null
  dados = r
  if (primeira) {
    principal = r.pokeafk.principal || conta?.nome || ''
    horario = r.pokeafk.horario
  }
}

$effect(() => {
  void ler()
  void tentar<'cofre.obter', { temLogin: boolean }>('cofre.obter', { contaId }).then((c) => {
    temLogin = !!c?.temLogin
  })
  // O estado da execução muda sozinho: relê a cada 2 s com o painel aberto.
  const timer = setInterval(() => void ler(), 2000)
  return () => clearInterval(timer)
})

async function definir(mudanca: { ligada?: boolean; horario?: string; principal?: string }) {
  const r = await tentar<'automacoes.definir', { ok: boolean }>('automacoes.definir', {
    id: contaId,
    ...mudanca,
  })
  if (!r?.ok) mensagem('erro', t('auto.naoSalvou'))
  await ler()
}

async function executar() {
  if (principal.trim() && principal.trim() !== dados?.pokeafk.principal)
    await definir({ principal: principal.trim() })
  const r = await tentar<'automacoes.executar', { ok: boolean }>('automacoes.executar', { id: contaId })
  if (!r?.ok) mensagem('aviso', t('auto.jaRodando'))
  await ler()
}

const quando = (ms: number) =>
  new Date(ms).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
</script>

<Modal titulo={t('auto.titulo', { conta: conta?.nome ?? '' })} {aoFechar} largura={520}>
  {#if dados}
    <section class="auto">
      <strong>{t('auto.pokeafkNome')}</strong>
      <p class="pequeno muted">{t('auto.pokeafkExplica')}</p>
      <label>
        {t('auto.principal')}
        <input
          class="campo"
          maxlength="40"
          bind:value={principal}
          onchange={() => principal.trim() && void definir({ principal: principal.trim() })}
        />
      </label>
      <div class="linha">
        <label class="caixa">
          <input type="checkbox" checked={dados.pokeafk.ligada} onchange={(ev) => void definir({ ligada: ev.currentTarget.checked, horario })} />
          {t('auto.agendar')}
        </label>
        <input class="campo hora" type="time" bind:value={horario} onchange={() => /^\d\d:\d\d$/.test(horario) && void definir({ horario })} />
      </div>
      <p class="pequeno muted">{t('auto.agendaDica')}</p>
      <p class="pequeno muted">{temLogin ? t('auto.senha') : t('auto.semLogin')}</p>
      <div class="linha">
        {#if dados.rodando}
          <button class="botao perigo" type="button" onclick={() => void tentar('automacoes.parar', { id: contaId }).then(ler)}>{t('auto.parar')}</button>
        {:else}
          <button class="botao primario" type="button" disabled={!temLogin} onclick={executar}>{t('auto.executar')}</button>
        {/if}
      </div>
      {#if dados.rodando}
        <div class="estado rodando pequeno">{t('auto.rodando', { etapa: dados.rodando.etapa })}</div>
      {/if}
      {#if dados.pokeafk.ultimo}
        <div class="estado pequeno" class:ruim={!dados.pokeafk.ultimo.ok}>
          {t('auto.ultima', { quando: quando(dados.pokeafk.ultimo.em) })}
          {dados.pokeafk.ultimo.resumo}
        </div>
      {:else if !dados.rodando}
        <p class="pequeno muted">{t('auto.nunca')}</p>
      {/if}
    </section>
  {/if}
</Modal>

<style>
  .auto {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--t12);
    color: var(--texto-2);
  }
  label.caixa {
    flex-direction: row;
    align-items: center;
    gap: 6px;
  }
  .linha {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .hora {
    width: 110px;
  }
  .estado {
    padding: 8px 10px;
    border-radius: var(--raio-s);
    border-left: 3px solid var(--ok, #3bb273);
    background: var(--fundo-app);
    white-space: pre-wrap;
  }
  .estado.rodando {
    border-left-color: var(--destaque, #2aa6d6);
  }
  .estado.ruim {
    border-left-color: var(--perigo, #d64545);
  }
</style>
