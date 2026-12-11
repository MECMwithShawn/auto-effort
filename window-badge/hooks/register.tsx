import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Run, Runs } from '../types'

// Claude's coral, so the window reads as Claude at a glance.
const CORAL = '#D97757'

// Codex's green, for the segment that shows another model at work.
const GREEN = '#0F9E6E'

// How often the folder of multi-model runs is read.
const POLL_MS = 2000

const LABEL = '✻  C L A U D E  ✻'

const runs = atom({ plugin: 'window-badge', key: 'runs' } as const, null)

const text = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''

/**
 * The live runs that multimodel/status records, one JSON file per run in
 * $XDG_RUNTIME_DIR/multimodel (or /tmp/multimodel), oldest first. Where /proc
 * is there, a file whose process is gone is left out.
 */
const scan = async ($: EngineInterface): Promise<Runs> => {
  const dir = `${(await $.env.get('XDG_RUNTIME_DIR')) || '/tmp'}/multimodel`
  const entries = await $.fs.list(dir).catch(() => [])

  if (entries.length === 0) {
    return null
  }

  const hasProc = await $.fs.exists('/proc/self').catch(() => false)
  const live: (Run & { started: number })[] = []

  for (const entry of entries) {
    const pid = /^(\d+)\.json$/.exec(entry.name)?.[1]

    if (pid === undefined || entry.kind !== 'file') {
      continue
    }

    if (hasProc && !(await $.fs.exists(`/proc/${pid}`).catch(() => false))) {
      continue
    }

    try {
      const run = JSON.parse(await $.fs.read(`${dir}/${entry.name}`))
      const effort = text(run.effort)

      live.push({
        kind: text(run.kind) || 'MODEL',
        detail: effort !== '' && effort !== '-' ? effort : text(run.model),
        task: text(run.task),
        started: typeof run.started === 'number' ? run.started : 0,
      })
    } catch {
      // Gone between the listing and the read, or not a run file.
    }
  }

  live.sort((a, b) => a.started - b.started)
  const first = live[0]

  return first === undefined
    ? null
    : { first: { kind: first.kind, detail: first.detail, task: first.task }, more: live.length - 1 }
}

const refresh = async ($: EngineInterface): Promise<void> => {
  const found = await scan($)

  if (JSON.stringify(found) !== JSON.stringify(await read($, runs))) {
    await update($, runs, () => found)
  }
}

/** `⇄ CODEX · medium · task  +2`, cut to `room` cells. */
const segment = (active: NonNullable<Runs>, room: number): string => {
  const { kind, detail, task } = active.first
  const more = active.more > 0 ? `  +${active.more}` : ''
  const main = [`⇄ ${kind}`, detail, task].filter(part => part !== '').join(' · ')
  const fit = Math.max(room - more.length, 2)
  const chars = [...main]

  return (chars.length > fit ? `${chars.slice(0, fit - 1).join('')}…` : main) + more
}

export const register: Register = on => {
  on('session.start', ($, e, next) => {
    $.clock.every(POLL_MS, () => refresh($).catch(() => undefined))

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    const { Box, Text } = $.ui.resolve(e)
    const active = await read($, runs)

    if (active === null) {
      return (
        <Box borderStyle="single" borderColor={CORAL} paddingX={1} justifyContent="center">
          <Text color={CORAL} bold>
            {LABEL}
          </Text>
        </Box>
      )
    }

    // The border and padding take four cells, the gap before the segment three.
    const room = e.props.bodyColumns - 4 - [...LABEL].length - 3

    return (
      <Box borderStyle="single" borderColor={CORAL} paddingX={1} justifyContent="center">
        <Text color={CORAL} bold>
          {LABEL}
        </Text>
        <Text color={GREEN} bold>
          {`   ${segment(active, room)}`}
        </Text>
      </Box>
    )
  })
}
