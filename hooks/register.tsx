import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Lettura } from '../types'

// Box sopra il prompt, sul modello del tutorial:
// ● cache 57m | contesto 103k 10% ▬▬▬ | settimana 4% ↻6g17h | costo API $1.07

const lettura = atom({ plugin: 'contatore-token', key: 'lettura' } as const, null)
const errore = atom({ plugin: 'contatore-token', key: 'errore' } as const, null)
const isHidden = atom({ plugin: 'contatore-token', key: 'isHidden' } as const, false)
const adesso = atom({ plugin: 'contatore-token', key: 'adesso' } as const, 0)

const k = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)

// Barretta di 10 tacche: piene quanto il contesto usato.
const barra = (percent: number) => {
  const piene = Math.max(0, Math.min(10, Math.round(percent / 10)))
  return { piene: '━'.repeat(piene), vuote: '━'.repeat(10 - piene) }
}

// Tempo che manca a una data, in forma corta: 6g17h, 3h20m, 45m.
const mancano = (ms: number) => {
  const minuti = Math.max(0, Math.floor(ms / 60000))
  const giorni = Math.floor(minuti / 1440)
  const ore = Math.floor((minuti % 1440) / 60)
  if (giorni > 0) return `${giorni}g${ore}h`
  if (ore > 0) return `${ore}h${minuti % 60}m`
  return `${minuti}m`
}

// Chiede a Claude Code i numeri della sessione. Non lancia mai: un problema
// finisce in `errore` e si vede nel box.
const leggi = async ($: EngineInterface): Promise<Lettura | null> => {
  try {
    const u = await $.session.usage()
    const sett = u.rateLimits.find(r => r.kind === 'seven_day')
    await update($, errore, () => null)
    return {
      tokens: u.context.tokens ?? null,
      percent: u.context.percent ?? null,
      cacheViva: u.promptCache?.isWarm ?? false,
      cacheScade: u.promptCache?.expiresAt ?? null,
      settimana: sett?.percentUsed ?? null,
      settimanaReset: sett?.resetsAt ?? null,
      usd: u.cost?.usd ?? null,
    }
  } catch (err) {
    const testo = err instanceof Error ? err.message : String(err)
    await update($, errore, () => testo)
    return null
  }
}

const aggiorna = async ($: EngineInterface) => {
  const nuova = await leggi($)
  if (nuova !== null) await update($, lettura, () => nuova)
  const ora = await $.clock.now()
  await update($, adesso, () => ora)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await aggiorna($)
    // Un battito al minuto: i minuti della cache e il reset scorrono da soli.
    $.clock.every(60_000, async () => {
      const ora = await $.clock.now()
      await update($, adesso, () => ora)
    })
    return r
  })

  // Claude Code avvisa quando i numeri cambiano: dopo ogni turno e quando
  // un limite si muove di un punto.
  on('session.measure', async ($, e, next) => {
    const r = await next(e)
    await aggiorna($)
    return r
  })

  // A ogni risposta del modello: il box si muove anche mentre Claude lavora.
  on('turn.step', async ($, e, next) => {
    const r = await next(e)
    await aggiorna($)
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await read($, isHidden))) {
      return next(e)
    }

    let l = await read($, lettura)
    if (l === null) {
      l = await leggi($)
      const trovata = l
      if (trovata !== null) await update($, lettura, () => trovata)
    }
    const problema = await read($, errore)
    const battito = await read($, adesso)
    const ora = battito > 0 ? battito : await $.clock.now()

    const { Box, Button, Text } = $.ui.resolve(e)

    if (problema !== null || l === null) {
      return (
        <Box>
          <Text dimColor>
            {problema !== null
              ? `Contatore: lettura non riuscita (${problema}) `
              : 'Contatore: in attesa della prima risposta '}
          </Text>
        </Box>
      )
    }

    const sep = <Text dimColor> | </Text>

    // Cache: pallino verde con i minuti che restano, grigio se scaduta.
    const cacheMin =
      l.cacheViva && l.cacheScade !== null ? mancano(l.cacheScade - ora) : null
    const cache = (
      <Text color={cacheMin !== null ? 'success' : 'inactive'}>
        {cacheMin !== null ? `● cache ${cacheMin}` : '○ cache scaduta'}
      </Text>
    )

    // Contesto: numeri e barretta; giallo dal 60%, rosso dall'80%.
    let contesto = null
    if (l.percent !== null) {
      const b = barra(l.percent)
      const tinta = l.percent >= 80 ? 'error' : l.percent >= 60 ? 'warning' : 'success'
      contesto = (
        <Text>
          contesto {l.tokens !== null ? `${k(l.tokens)} ` : ''}
          {l.percent}%{' '}
          <Text color={tinta}>{b.piene}</Text>
          <Text color="inactive">{b.vuote}</Text>
        </Text>
      )
    }

    // Limite settimanale con il conto alla rovescia del reset.
    let settimana = null
    if (l.settimana !== null) {
      const reset =
        l.settimanaReset !== null
          ? ` ↻${mancano(Date.parse(l.settimanaReset) - Date.now())}`
          : ''
      settimana = (
        <Text>
          settimana {l.settimana}%{reset}
        </Text>
      )
    }

    const costo = l.usd !== null ? <Text>costo API ${l.usd.toFixed(2)}</Text> : null

    const pezzi = [cache, contesto, settimana, costo].filter(p => p !== null)

    return (
      <Box>
        <Text>
          {pezzi.map((p, i) => (
            <Text key={`p${i}`}>
              {i > 0 ? sep : null}
              {p}
            </Text>
          ))}{' '}
        </Text>
        <Button
          key="nascondi"
          label="Nascondi"
          onPress={() => update($, isHidden, () => true)}
        />
      </Box>
    )
  })
}
