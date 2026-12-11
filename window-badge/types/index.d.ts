/** A run Claude handed to another model, as the banner shows it. */
export type Run = {
  /** CODEX, LOCAL, ... */
  kind: string
  /** The effort, or the model where the run has no effort. */
  detail: string
  task: string
}

/** The oldest live run and how many more there are; null when none. */
export type Runs = { first: Run; more: number } | null

declare module 'claude-code' {
  interface PluginState {
    'window-badge': { runs: Runs }
  }
}
