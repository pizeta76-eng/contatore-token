export type Lettura = {
  /** Contesto: token dell'ultima richiesta e percentuale della finestra. */
  tokens: number | null
  percent: number | null
  /** Cache dei prompt: viva o no, e quando scade (millisecondi di $.clock.now()). */
  cacheViva: boolean
  cacheScade: number | null
  /** Limite settimanale dell'abbonamento: percentuale usata e reset (ISO 8601). */
  settimana: number | null
  settimanaReset: string | null
  /** Costo stimato a listino API, in dollari. */
  usd: number | null
}

declare module 'claude-code' {
  interface PluginState {
    'contatore-token': {
      lettura: Lettura | null
      errore: string | null
      isHidden: boolean
      /** L'ora dell'ultimo battito del timer: fa scorrere i minuti della cache. */
      adesso: number
    }
  }
}
