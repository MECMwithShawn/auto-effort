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
  // A report that earlier work is wrong is never low, whatever the model says.
  rating = 'low'
  await $.prompt.submit({ text: 'video 1 4:15 you didnt highlight the 6 files like you typically do' })
  expect(await step()).toBe('medium')

  // A short message that sets off or carries on work is never low.
  for (const text of [
    'dragged it in, make sure its private so i can review it once uploaded',
    'add the acronym listening check to the kit',
    'ugh, 1:28 he said deisa instead of "DISA" DISS-uh',
    'make private, lets fix it before it gets views',
    'signed in',
    'its in',
    'both',
    '1-3 all those sounds good',
  ]) {
    await $.prompt.submit({ text })
    expect(await step()).toBe('medium')
  }

  // Small talk stays low.
  await $.prompt.submit({ text: 'lol nice, thanks!' })
  expect(await step()).toBe('low')

  // A question holding a work word is still rated as a question.
  await $.prompt.submit({ text: 'whats the command to update all packages' })
  expect(await step()).toBe('low')

  // Work set off by a finished background task does not stay on low.
  await $.prompt.submit({ text: 'what is a symlink?' })
  expect(await step()).toBe('low')
  await $.prompt.submit({ text: '<task-notification>done</task-notification>', isMeta: true })
  expect(await step()).toBe('medium')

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

test('an auto goal runs step by step, each step at the level the planner chose', async ($, on) => {
  const sent: unknown[] = []
  const prompts: string[] = []
  const plans = [
    { done: false, step: 'Run the test suite and list the failures', effort: 'low' },
    { done: false, step: 'Find the root cause of the flaky upload test', effort: 'high' },
    { done: true, step: '', effort: 'low' },
  ]
  const toasts: unknown[] = []

  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(e)

    return { value: undefined }
  })
  on('clock.now', () => ({ value: 0 }))
  on('model.complete', () => ({
    value: { isAnswered: true, text: JSON.stringify(plans.shift()), usage: USAGE },
  }))
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)

    return { text: e.text }
  })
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
  on('turn.complete', () => ({ text: '' }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))

  const step = async () => {
    await $.turn.start({ text: prompts.at(-1) ?? '', turnId: 't1' })

    for await (const _ of $.turn.step({ ...STEP })) {
      // drain
    }

    return sent.at(-1)
  }

  const done = (reason: 'answer' | 'aborted' = 'answer') =>
    $.turn.complete({
      answer: 'Report of the step.',
      durationMs: 1,
      isAborted: reason === 'aborted',
      turnId: 't1',
      reason,
    })

  const started = await $.command.run({
    command: 'auto-goal',
    args: 'Make the test suite pass',
    origin: { kind: 'composer' },
  })
  await new Promise(resolve => setTimeout(resolve, 300))
  expect(started.text).toContain('Auto goal set')
  expect(prompts.at(-1)).toContain('Step 1: Run the test suite and list the failures')
  expect(await step()).toBe('low')

  await done()
  expect(prompts.at(-1)).toContain('Step 2: Find the root cause of the flaky upload test')
  expect(await step()).toBe('high')

  // The planner says the goal is met: no further prompt.
  const before = prompts.length
  await done()
  expect(prompts.length).toBe(before)
  expect((await $.command.run({ command: 'auto-goal', args: '' })).text).toContain('No auto goal')

  // An interrupted step ends the goal.
  plans.push({ done: false, step: 'Write the changelog entry', effort: 'medium' })
  await $.command.run({ command: 'auto-goal', args: 'Ship the release notes' })
  await new Promise(resolve => setTimeout(resolve, 300))
  expect(await step()).toBe('medium')
  await done('aborted')
  expect(prompts.length).toBe(before + 1)
  expect((await $.command.run({ command: 'auto-goal', args: '' })).text).toContain('No auto goal')

  const shown = await $.command.run({ command: 'auto-effort', args: 'log' })
  expect(shown.text).toContain('picked high (auto goal planner (haiku)); sent high')
})
