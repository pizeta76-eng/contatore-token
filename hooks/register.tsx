import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Lettura } from '../types'

// Box sopra il prompt, sul modello del tutorial:
// ● cache 57m | contesto 103k 10% ■■■■ | settimana 4% ↻6g17h | costo API $1.07
//
// Regola di funzionamento: i numeri si raccolgono negli eventi (fine turno,
// misura, compattazione); il disegno del box legge soltanto, non scrive.

const lettura = atom({ plugin: 'contatore-token', key: 'lettura' } as const, null)
const errore = atom({ plugin: 'contatore-token', key: 'errore' } as const, null)
const isHidden = atom({ plugin: 'contatore-token', key: 'isHidden' } as const, false)
const adesso = atom({ plugin: 'contatore-token', key: 'adesso' } as const, 0)

const VERDE = '#4caf6e'
const GIALLO = '#e2a94e'
const ROSSO = '#e0645b'
const SPENTO = '#8a8f8c'
const TACCHE = 10

const k = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)

// Tempo che manca, in forma corta: 6g17h, 3h20m, 45m.
const mancano = (ms: number) => {
  const minuti = Math.max(0, Math.floor(ms / 60000))
  const giorni = Math.floor(minuti / 1440)
  const ore = Math.floor((minuti % 1440) / 60)
  if (giorni > 0) return `${giorni}g${ore}h`
  if (ore > 0) return `${ore}h${minuti % 60}m`
  return `${minuti}m`
}

// Chiede a Claude Code i numeri della sessione e li salva nello stato.
// Chiamata solo dagli eventi, mai dal disegno.
const raccogli = async ($: EngineInterface) => {
  try {
    const u = await $.session.usage()
    const sett = u.rateLimits.find(r => r.kind === 'seven_day')
    const nuova: Lettura = {
      tokens: u.context.tokens ?? null,
      percent: u.context.percent ?? null,
      cacheViva: u.promptCache?.isWarm ?? false,
      cacheScade: u.promptCache?.expiresAt ?? null,
      settimana: sett?.percentUsed ?? null,
      settimanaReset: sett?.resetsAt ?? null,
      usd: u.cost?.usd ?? null,
    }
    await update($, lettura, () => nuova)
    await update($, errore, () => null)
  } catch (err) {
    const testo = err instanceof Error ? err.message : String(err)
    await update($, errore, () => testo)
  }
  const ora = await $.clock.now()
  await update($, adesso, () => ora)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await raccogli($)
    // Un battito al minuto: scorrono i minuti della cache e il reset.
    $.clock.every(60_000, async () => {
      const ora = await $.clock.now()
      await update($, adesso, () => ora)
    })
    return r
  })

  // Fine di ogni turno della conversazione principale.
  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined) await raccogli($)
    return r
  })

  // Claude Code spinge una misura quando contesto, costo o limiti cambiano,
  // anche a metà turno.
  on('session.measure', async ($, e, next) => {
    const r = await next(e)
    await raccogli($)
    return r
  })

  on('session.compact', async ($, e, next) => {
    const r = await next(e)
    await raccogli($)
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await read($, isHidden))) return next(e)

    const l = await read($, lettura)
    const problema = await read($, errore)
    const battito = await read($, adesso)
    const ora = battito > 0 ? battito : await $.clock.now()

    const { Box, Button, Text } = $.ui.resolve(e)

    if (l === null || problema !== null) {
      return (
        <Box flexDirection="row" paddingX={1}>
          <Text dimColor wrap="truncate-end">
            {problema !== null
              ? `Contatore: lettura non riuscita (${problema})`
              : 'Contatore: in attesa della prima risposta'}
          </Text>
        </Box>
      )
    }

    // Cache: minuti che restano, verde; grigio se scaduta.
    const cacheMin =
      l.cacheViva && l.cacheScade !== null && l.cacheScade > ora
        ? mancano(l.cacheScade - ora)
        : null

    // Contesto: tacche piene quanto la percentuale; giallo dal 60%, rosso dall'80%.
    const pct = l.percent ?? 0
    const piene = Math.max(0, Math.min(TACCHE, Math.round(pct / 10)))
    const tinta = pct >= 80 ? ROSSO : pct >= 60 ? GIALLO : VERDE

    // Limite settimanale con il conto alla rovescia del reset.
    const reset =
      l.settimanaReset !== null ? ` ↻${mancano(Date.parse(l.settimanaReset) - Date.now())}` : ''

    return (
      <Box
        flexDirection="row"
        alignItems="center"
        columnGap={1}
        flexWrap="wrap"
        paddingX={1}
      >
        {/* Ogni voce tiene la sua larghezza piena (flexShrink 0): niente «…». */}
        <Box flexShrink={0}>
          <Text bold color={cacheMin !== null ? VERDE : SPENTO}>
            {cacheMin !== null ? `● cache ${cacheMin}` : '○ cache scaduta'}
          </Text>
        </Box>
        {l.percent !== null ? (
          <Box flexShrink={0}>
            <Text>
              <Text dimColor>{'| '}</Text>
              {`contesto ${l.tokens !== null ? `${k(l.tokens)} ` : ''}${l.percent}% `}
              <Text color={tinta}>{'■'.repeat(piene)}</Text>
              <Text color={SPENTO} dimColor>
                {'■'.repeat(TACCHE - piene)}
              </Text>
            </Text>
          </Box>
        ) : null}
        {l.settimana !== null ? (
          <Box flexShrink={0}>
            <Text>
              <Text dimColor>{'| '}</Text>
              {`settimana ${Math.round(l.settimana)}%${reset}`}
            </Text>
          </Box>
        ) : null}
        {l.usd !== null ? (
          <Box flexShrink={0}>
            <Text>
              <Text dimColor>{'| '}</Text>
              {`costo API $${l.usd.toFixed(2)}`}
            </Text>
          </Box>
        ) : null}
        <Box flexGrow={1} flexShrink={1} />
        {/* Se la riga non basta, il pulsante va a capo invece di tagliarsi. */}
        <Box flexShrink={0}>
          <Button
            key="nascondi"
            label="Nascondi"
            onPress={() => update($, isHidden, () => true)}
          />
        </Box>
      </Box>
    )
  })
}
