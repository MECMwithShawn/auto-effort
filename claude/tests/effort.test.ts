import { expect, test } from 'claude-code/testing'

const USAGE = {
  input_tokens: 1,
  output_tokens: 1,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
}

const STEP = {
  turnId: 't1',
  index: 0,
  model: 'opus',
  effort: 'medium',
  messageCount: 1,
} as const

test('the level rated for a prompt is the effort its request carries', async ($, on) => {
  const sent: unknown[] = []
  let rating = 'high'
  let asked = 0

  on('ui.status', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 0 }))
  on('model.complete', () => {
    asked += 1

    return { value: { isAnswered: true, text: rating, usage: USAGE } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {}, isError: true }))
  on('turn.step', async function* (_, e) {
    sent.push(e.effort)

    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: [],
      stopReason: 'end_turn',
      usage: null,
    }
  })

  const step = async (input: object = {}) => {
    for await (const _ of $.turn.step({ ...STEP, ...input })) {
      // drain
    }

    return sent.at(-1)
  }

  // The model's rating is used.
  await $.prompt.submit({ text: 'Add a retry with backoff to the uploader and cover it with tests' })
  expect(await step()).toBe('high')

  // A short follow-up keeps the level and asks nobody.
  const before = asked
  await $.prompt.submit({ text: 'ok do it' })
  expect(asked).toBe(before)
  expect(await step()).toBe('high')

  // An easy question goes low without a model call.
  await $.prompt.submit({ text: 'what is a symlink?' })
  expect(asked).toBe(before)
  expect(await step()).toBe('low')

  // The rules push a low rating up when the prompt says a fix failed.
  rating = 'low'
  await $.prompt.submit({ text: 'the login page is still broken after that change, same error' })
  expect(await step()).toBe('high')

  // A subagent's request is left alone.
  expect(await step({ agentId: 'a1' })).toBe('medium')

  // Two failed shell commands leave the running turn alone and raise the
  // next prompt one step.
  rating = 'medium'
  await $.prompt.submit({ text: 'Update the build script so it also packages the icons folder' })
  expect(await step()).toBe('medium')
  await $.tool.call({ tool: 'Bash', command: 'make' })
  await $.tool.call({ tool: 'Bash', command: 'make' })
  expect(await step()).toBe('medium')
  await $.prompt.submit({ text: 'Now also package the fonts folder in that script' })
  expect(await step()).toBe('high')
  // A /goal is rated on its text; other slash commands are left alone.
  rating = 'high'
  await $.prompt.submit({
    text: '/goal Produce the full tutorial video and review it end to end',
    command: { name: 'goal', args: 'Produce the full tutorial video and review it end to end' },
  })
  expect(await step()).toBe('high')
  await $.prompt.submit({ text: '/compact', command: { name: 'compact', args: '' } })
  expect(await step()).toBe('medium')
  // The log names each decision, what decided it, and what was sent.
  const shown = await $.command.run({ command: 'auto-effort', args: 'log' })
  expect(shown.text).toContain('"what is a symlink?"')
  expect(shown.text).toContain('picked low (quick-question rule); sent low; session was medium')
  expect(shown.text).toContain('2 failed commands, next prompt raised')
  expect(shown.text).toContain('raised after failures); sent high')
  expect(shown.text).toContain('/goal text); sent high')
})
