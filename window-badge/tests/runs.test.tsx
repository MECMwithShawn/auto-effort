import { expect, mock, test } from 'claude-code/testing'

const BAND = {
  plugin: 'window-badge',
  component: 'AbovePrompt',
  requestId: 'band',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const DIR = '/run/user/1000/multimodel'

type File = { pid: number; alive: boolean; json: object }

const run = (pid: number, alive: boolean, json: object): File => ({ pid, alive, json })

test('the banner shows live multi-model runs and drops stale ones', async ($, on) => {
  let files: File[] = []

  const clock = mock.clock(on)
  mock.env(on, { XDG_RUNTIME_DIR: '/run/user/1000' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', (_, e) => {
    return {
      value: (e.path === DIR ? files : []).map(file => ({ name: `${file.pid}.json`, kind: 'file', size: 1, mtimeMs: 0, isLink: false })),
    }
  })
  on('fs.exists', (_, e) => ({
    value: e.path === '/proc/self' || files.some(file => file.alive && e.path === `/proc/${file.pid}`),
  }))
  on('fs.read', (_, e) => ({
    value: JSON.stringify(files.find(file => e.path === `${DIR}/${file.pid}.json`)?.json),
  }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const segment = async (surface: 'terminal' | 'desktop') => {
    const ui = await $.ui.mount({ ...BAND, surface })
    const found = await ui.find({ type: 'Text', text: /⇄/ })
    const label = await ui.find({ type: 'Text', text: /C L A U D E/ })
    await ui.unmount()
    expect(label).toBeDefined()

    return found?.text.trim()
  }

  // No runs: the coral banner alone.
  await clock.advance(2000)
  expect(await segment('terminal')).toBeUndefined()

  // A Codex run shows its effort; a dead process's file is left out.
  files = [
    run(111, true, { pid: 111, kind: 'CODEX', model: 'codex', effort: 'medium', task: 'reviewing 0.14.1', started: 10 }),
    run(222, false, { pid: 222, kind: 'LOCAL', model: 'qwen3:8b', effort: '-', task: 'stale', started: 5 }),
  ]
  await clock.advance(2000)
  for (const surface of ['terminal', 'desktop'] as const) {
    expect(await segment(surface)).toBe('⇄ CODEX · medium · reviewing 0.14.1')
  }

  // Several live runs: the oldest first, then +N. A local run shows its model.
  files = [
    files[0]!,
    run(333, true, { pid: 333, kind: 'LOCAL', model: 'qwen3:8b', effort: '-', task: 'wording pass', started: 1 }),
  ]
  await clock.advance(2000)
  expect(await segment('terminal')).toBe('⇄ LOCAL · qwen3:8b · wording pass  +1')

  // A narrow band cuts the task, never the count.
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: { ...BAND.props, bodyColumns: 51 } })
  const cut = (await ui.find({ type: 'Text', text: /⇄/ }))?.text.trim()
  await ui.unmount()
  expect(cut).toBe('⇄ LOCAL · qwen3:8b · w…  +1')

  // When the runs end, the segment goes.
  files = []
  await clock.advance(2000)
  expect(await segment('terminal')).toBeUndefined()
})
