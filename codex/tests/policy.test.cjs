'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { chooseEffort } = require('../policy.cjs');
const standard = ['low', 'medium', 'high', 'xhigh'];
const choose = (text, options = {}) => chooseEffort({ text, supportedEfforts: standard, ...options });

test('small requests and incidental technical terms', () => {
  for (const text of [
    'What does MVCC stand for?',
    'Please correct the spelling of authentication in the dialog.',
    'Rename the security architecture slide to Overview.',
    'What is a deadlock?',
    'Suggest a commit message for the fix.',
    'What is 21 times 8?',
    'Summarize this error message in one sentence.'
  ]) assert.equal(choose(text), 'low', text);
});

test('routine work and attachments', () => {
  for (const text of [
    'Add keyboard navigation to the menu.',
    'Write unit tests for this reducer.',
    'Add a button to open the security settings.',
    'Read the attached diff and describe the behavior change.'
  ]) assert.equal(choose(text), 'medium', text);
  assert.equal(choose('', { hasAttachment: true }), 'medium');
  assert.equal(choose(' ', {}), null);
  assert.equal(choose('return only YES', { hasAttachment: true }), 'medium');
});

test('complex investigation and consequential decisions', () => {
  for (const text of [
    'Find the root cause of a queue that drains twice.',
    'Find out why the renderer hangs under load.',
    'Determine which consumer occasionally deadlocks.',
    'Refactor the scheduler across all packages.',
    'What is the root cause of this race condition?'
  ]) assert.equal(choose(text), 'high', text);
  for (const text of [
    'Plan a production database migration with rollback.',
    'Evaluate our tenant isolation against this threat model.',
    'Design the storage architecture for the next release.',
    'Fix the typo and then review our access control design.'
  ]) assert.equal(choose(text), 'xhigh', text);
});

test('retry and continuity respect the active model and previous turn', () => {
  assert.equal(choose('The patch failed. Try again.'), 'high');
  assert.equal(choose('It still crashes.', { previousEffort: 'high' }), 'xhigh');
  assert.equal(choose('go ahead', { previousEffort: 'high' }), 'high');
  assert.equal(choose('ok, continue.', { previousEffort: 'xhigh' }), 'xhigh');
  assert.equal(choose('Keep going.', { previousEffort: 'low' }), 'low');
  assert.equal(choose('yes'), 'low');
  assert.equal(choose('Translate “please try again” into French.'), 'low');
  assert.equal(choose('Rename the test', { previousEffort: 'xhigh' }), 'low');
  assert.equal(choose('continue', { previousEffort: 'low', previousFailed: true }), 'high');
  assert.equal(choose('Fix it.', { previousEffort: 'high', previousFailed: true }), 'xhigh');
  assert.equal(choose('Go ahead.', { previousEffort: 'xhigh', previousFailed: true }), 'xhigh');
  assert.equal(choose('Rename this file.', { previousEffort: 'high', previousFailed: true }), 'low');
});

test('source blocks, pasted size and supported IDs', () => {
  const code = '```txt\n' + 'design the production database architecture\n'.repeat(4000) + '```';
  assert.equal(choose('Rename this constant\n' + code), 'low');
  assert.equal(choose(code), 'medium');
  assert.equal(choose('Return only YES\n> design our authentication'), 'low');
  assert.equal(choose('field=value\n'.repeat(3000)), 'medium');
  assert.equal(choose('Plan a production database migration', { supportedEfforts: ['high', 'low'] }), 'high');
  assert.equal(choose('Diagnose the memory leak', { supportedEfforts: ['low', 'xhigh'] }), 'xhigh');
  assert.equal(choose('Hello', { supportedEfforts: [{ reasoningEffort: 'minimal' }, { reasoningEffort: 'high' }] }), 'minimal');
  assert.equal(choose('Hello', { supportedEfforts: ['turbo', null, {}] }), null);
  assert.equal(choose('Hello', { supportedEfforts: [] }), null);
  assert.equal(chooseEffort(), null);
});

test('decision questions, complex scopes and UI labels', () => {
  const cases = [
    ['What is 2 + 2?', 'low'],
    ['How do I spell accommodate?', 'low'],
    ['What is a threat model?', 'low'],
    ['What is the safest way to migrate our production database?', 'xhigh'],
    ['What are the tradeoffs between sharding and replication?', 'high'],
    ['How should we isolate tenants in a shared database?', 'xhigh'],
    ['Debug a failing distributed transaction across three services.', 'high'],
    ['Find the capital of France.', 'low'],
    ['Rename this component across all packages while preserving backward compatibility.', 'high'],
    ['Summarize the following paragraph.', 'low'],
    ['Implement the UI for the security settings page', 'medium'],
    ['What is the name of the security architecture diagram?', 'low'],
    ['Plan a migration with zero downtime for a database serving millions of users.', 'high'],
  ];
  for (const [input, expected] of cases) assert.equal(choose(input), expected, input);
});

test('a whole question wrapped in inline backticks still selects low effort', () => {
  for (const text of ['Define a mutex', '`Define a mutex`']) {
    assert.equal(chooseEffort({ text, supportedEfforts: ['low', 'medium', 'high'] }), 'low');
  }
});

test('quick status checks are low and failure investigations still escalate', () => {
  for (const text of ['test', 'testing', 'ping', 'working?', 'Is the mod active?', 'Does it work now?', 'Any updates?']) {
    assert.equal(choose(text, { previousEffort: 'high' }), 'low');
  }
  assert.equal(choose('Still not working.'), 'high');
  assert.equal(choose('Test the new menu interaction.'), 'medium');
  assert.equal(choose('Working? Diagnose the intermittent crash.'), 'high');
});

test('unfamiliar casual wording defaults to low while requests for work still escalate', () => {
  for (const text of ["i thought any chat type prompts should be low?", "That makes sense to me.",
    "Do you remember what we were talking about?", "How is it looking today?", "Sounds good!"]) {
    assert.equal(choose(text, {previousEffort: 'high'}), 'low');
  }
  assert.equal(choose("Could you update the landing page?"), 'medium');
  assert.equal(choose("Could you diagnose this intermittent memory leak?"), 'high');
});

test('plain crash reports and crash investigations select high', () => {
  assert.equal(choose('explorer crashed i was taken back to login btw'), 'high');
  assert.equal(choose("why is auto effort staying on low even when we're troubleshooting a crash"), 'high');
  assert.equal(choose('Explorer crashed'), 'high');
  assert.equal(choose('Troubleshooting a crash'), 'high');
  assert.equal(choose('Why did Explorer crash?'), 'high');
  assert.equal(choose('The app crashes randomly'), 'high');
  assert.equal(choose('I was kicked back to the login screen'), 'high');
  assert.equal(choose('What is a crash?'), 'low');
  assert.equal(choose('Fix the spelling of crashed'), 'low');
});

test('Routine work selects medium', () => {
  for (const text of [
    "ok update the repo",
    "put it on the desktop",
    "could we build a special launcher that always uses both",
    "can you prevent the taskbar icons from being moved around",
    "can you request claude review here as well like our superbrain layout works"
  ]) assert.equal(choose(text), 'medium', text);
});

test('Investigation selects high', () => {
  for (const text of [
    "ok do a full audit of the auto effort rules",
    "Audit all effort rules and check for regressions",
    "It never crashed until I upgraded",
    "Why does my laptop freeze every time I wake it?",
    "The app keeps freezing and logging me out",
    "The app keeps hanging after the update",
    "Check the logs and figure out why the session ended"
  ]) assert.equal(choose(text), 'high', text);
});

test('Low-risk wording selects low', () => {
  for (const text of [
    "Correct the heading of the security guide",
    "Correct the capitalization in the authentication error message",
    "No more crashes, thanks!",
    "It no longer crashes",
    "It hasn’t crashed since the fix",
    "Explain what a crash course is"
  ]) assert.equal(choose(text), 'low', text);
});

test('Retry after low selects high', () => {
  for (const text of [
    "same error",
    "same issue again",
    "auto effort isnt running correctly here again also",
    "still getting the same error"
  ]) assert.equal(choose(text, {previousEffort: 'low'}), 'high', text);
});

test('Continuation after high selects high', () => {
  for (const text of [
    "yes please",
    "please do",
    "please continue",
    "continue please",
    "sounds good, proceed"
  ]) assert.equal(choose(text, {previousEffort: 'high'}), 'high', text);
});

test('Retry after high selects xhigh', () => {
  for (const text of [
    "same problem"
  ]) assert.equal(choose(text, {previousEffort: 'high', previousFailed: true}), 'xhigh', text);
});

test('Diagnostic wording selects high', () => {
  for (const text of [
    "what is causing the deadlock in the queue worker?",
    "correct the race condition in the payment worker"
  ]) assert.equal(choose(text), 'high', text);
});

test('Risk wording selects ultra', () => {
  for (const text of [
    "what are the security vulnerabilities in our auth flow",
    "correct the data corruption in the ledger migration"
  ]) assert.equal(choose(text, {supportedEfforts: [...standard, 'max', 'ultra']}), 'ultra', text);
});

test('Routine wording selects medium', () => {
  for (const text of [
    "Add an authentication field to the User model",
    "Review the wording in SECURITY.md",
    "Add the same error handling to the parser",
    "Use the same error message as the login page",
    "Return the same error code for both endpoints",
    "Fix the hanging indent",
    "Implement Object.freeze on our config",
    "Replace the architecture diagram PNG"
  ]) assert.equal(choose(text), 'medium', text);
});

test('long pasted lines retain instructions and fence boundaries', () => {
  const line = 'a'.repeat(3500);
  assert.equal(choose(['See logs', line, 'Investigate the memory leak', line].join('\n')), 'high');
  const block = 'a'.repeat(17000);
  assert.equal(choose(['Rename this constant', '```', block, '```', block,
    '```', 'Audit tenant isolation', '```'].join('\n')), 'low');
});
