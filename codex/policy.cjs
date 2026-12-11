'use strict';

// Rank only recognized effort IDs. A new, unknown ID could mean "automatic".
const levels = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const low = levels.indexOf('low');
const medium = levels.indexOf('medium');
const high = levels.indexOf('high');
const strongest = levels.length - 1;

const retry = /\b(?:try again|still (?:fails?|failing|broken|crashes|hangs|doesn.t work|not (?:fixed|working))|(?:didn.t|did not|doesn.t|does not) (?:work|fix|resolve|help)|(?:fix|patch|attempt) (?:failed|broke)|same (?:error|bug|failure) (?:again|persists)|regressed again)\b/i;
const continuation = /^(?:(?:yes|okay|ok|sure)[,\s]*)?(?:yes|ok(?:ay)?|sure|continue|go on|go ahead|proceed|(?:do|fix) (?:it|that)|carry on|keep going|finish (?:it|that))?[.!\s]*$/i;
const simpleEdit = /^(?:fix (?:a |the |this |these |some )?(?:typos?|spelling|grammar)|(?:correct|proofread|translate|rephrase|capitalize|lowercase|alphabetize|spell|rename)\b|(?:write|suggest|draft|give me) (?:a |an )?(?:commit message|one.line (?:summary|description)|title)\b)/i;
const simpleQuestion = /^(?:what (?:is|are) (?:the (?:name|meaning|spelling) of |an? |the )?[\w \-/]{1,65}\??$|what (?:does|do) .{1,65} (?:mean|stand for)\b|define\b|(?:say|reply with|return only)\b|(?:hi|hello|hey|thanks|thank you)[!. ]*$)/i;
const statusCheck = /^(?:(?:is (?:it|this|that|the mod|the app|the launcher) )?(?:still )?(?:working|running|active|ready|connected|done)(?: now| yet)?|does (?:it|this|that) work(?: now)?|status(?: update)?|any updates?|ping|test(?:ing)?)[?!.]*$/i;
// Look for an assignment before raising ordinary conversation to medium.
const routineTask = /^(?:(?:i (?:need|want) you to|let['’]s|will you|would you mind)\s+)?(?:add|build|change|check|code|configure|create|debug|deploy|design|diagnose|edit|evaluate|fix|generate|implement|inspect|install|integrate|investigate|migrate|modify|patch|plan|publish|read|refactor|remove|replace|review|run|set up|test|trace|troubleshoot|update|validate|verify|write)\s+\S/i;
const dataAssignment = /^[\w.-]+=[^\s]+$/;
const shortSummary = /^summari[sz]e\b.{0,100}\b(?:one (?:sentence|line)|briefly)\b/i;
const factualLookup = /^(?:how (?:do (?:i|you)|to) spell\b|(?:find|tell me) the capital of [\w -]+[.?]?$|(?:what(?:'s| is)|calculate)\s+[-+*/×÷()\d.\s]+[?!.]?$|summari[sz]e (?:this|the following) (?:paragraph|sentence)\b)/i;
const decisionQuestion = /\b(?:safest|best (?:way|approach|design)|trade.?offs?|root[ -]cause|bottleneck|how (?:should|would)|which (?:strategy|approach))\b/i;
const displayLabel = /\b(?:security|authentication|architecture) (?:settings (?:page|dialog|screen)|(?:tab|icon|label|button))\b/gi;
const diagnosticQuestion = /^(?:why\b|what (?:is|causes?|caused) (?:the )?(?:root cause|reason|source|bottleneck)\b)/i;
const riskAction = /\b(?:design|architect|plan|decide|implement|audit|assess|review|investigate|validate|evaluate|secure|harden|rotate|recover|restore|migrate|deploy|roll ?back|model|analy[sz]e|redesign|replace)\b/i;
const riskSubject = /\b(?:architecture|architectural|security|vulnerabilit(?:y|ies)|threat model(?:ing|ling)?|privilege escalation|tenant isolation|isolat(?:e|ing) tenants|access control|authori[sz]ation|authentication|cryptograph\w*|encryption keys?|production (?:data(?:base)?|migration|credentials|keys?)|data (?:loss|corruption)|disaster recovery)\b/i;
const riskTask = /\b(?:threat[ -]model (?:this|the|our)|(?:security|architecture|architectural) (?:review|audit) (?:of|for)|design (?:a |the |our )?(?:distributed system|multi.tenant system)|prevent (?:data loss|privilege escalation))\b/i;
const hardProblem = /\b(?:crash(?:es|ed|ing)?|deadlocks?|race conditions?|intermittent(?:ly)?|sporadic(?:ally)?|flaky|nondeterminis\w*|non-determinis\w*|distributed transactions?|root[ -]cause|memory leak|segfault|stack corruption|concurrency|under load|data (?:loss|corruption)|cross.service|backward.compatib\w*|trade.?offs?)\b/i;
const investigate = /\b(?:troubleshoot(?:ing)?|debug(?:ging)?|diagnose|investigate|trace|isolate|profile|reproduce|compare|design|migrate|refactor|implement|fix|find|explain|analy[sz]e|determine|evaluate|rename|plan|trade.?offs?)\b/i;
const incident = /\b(?:crash(?:ed|es|ing)|(?:sent|taken|kicked|dropped) (?:me )?back to (?:the )?log[ -]?in|deadlocks?|segfaults?|(?:loses|corrupts) data|(?:hangs|leaks|fails) (?:randomly|intermittently|under load))\b/i;
const broadWork = /\b(?:end.to.end|multi.service|across (?:the (?:whole|entire) |all |multiple |several |two |three |four |\d+ )?(?:codebase|repos?(?:itories)?|services|packages|modules)|large.scale|zero.downtime)\b/i;

function advertisedLevels(supportedEfforts) {
  const result = new Map();
  if (!Array.isArray(supportedEfforts)) return result;
  for (const entry of supportedEfforts) {
    const id = typeof entry === 'string' ? entry : entry?.reasoningEffort;
    if (typeof id !== 'string') continue;
    const rank = levels.indexOf(id.toLowerCase());
    if (rank >= 0) result.set(rank, id);
  }
  return result;
}

function nearest(available, target) {
  // Prefer the higher supported neighbor when two levels are equally close.
  return [...available.keys()].sort((a, b) =>
    Math.abs(a - target) - Math.abs(b - target) || b - a
  )[0];
}

function retryRank(earlier, available) {
  const next = [...available.keys()].filter(rank => rank > earlier);
  if (earlier < 0 || !next.length) return Math.max(high, earlier);
  return Math.max(high, Math.min(...next));
}

function clauseRank(clause, earlier, available) {
  const request = clause.replace(/^(?:(?:please|just|can you|could you|would you)\s+)+/i, '').trim();
  if (/^rename\b/i.test(request) && broadWork.test(request)) return high;
  if (statusCheck.test(request) || simpleEdit.test(request) || shortSummary.test(request) || factualLookup.test(request)) return low;
  if (diagnosticQuestion.test(request) && hardProblem.test(request)) return high;
  if (simpleQuestion.test(request) && !decisionQuestion.test(request)) return low;
  if (retry.test(request)) return retryRank(earlier, available);
  const subject = request.replace(displayLabel, 'interface');
  if (riskTask.test(subject) || ((riskAction.test(subject) || decisionQuestion.test(subject)) && riskSubject.test(subject))) return strongest;
  if ((investigate.test(request) && (hardProblem.test(request) || broadWork.test(request))) || incident.test(request)) return high;
  return routineTask.test(request) || dataAssignment.test(request) ? medium : low;
}

function requestProse(raw) {
  const lines = [];
  let fence = '';
  for (const line of raw.split('\n')) {
    const marker = line.match(/^[ \t]*(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence)) fence = '';
    } else if (!fence && !/^\s*>/.test(line)) {
      lines.push(line.replace(/`[^`\n]+`/g, ' term '));
    }
  }
  return lines.join('\n');
}

function chooseEffort({ text, hasAttachment = false, previousEffort, previousFailed = false, supportedEfforts } = {}) {
  const available = advertisedLevels(supportedEfforts);
  if (!available.size) return null;
  const trimmed = typeof text === 'string' ? text.trim() : '';
  const raw = trimmed.replace(/^`([^`\n]+)`$/, '$1');
  if (!raw && !hasAttachment) return null;
  const previous = typeof previousEffort === 'string' ? levels.indexOf(previousEffort.toLowerCase()) : -1;
  if (raw && !hasAttachment && continuation.test(raw)) {
    const continued = previous < 0 ? low : previous;
    return available.get(nearest(available, previousFailed ? retryRank(previous, available) : continued));
  }
  // Ignore quoted material and code samples when identifying the requested action.
  // Bound work on pasted logs. Their size alone should never raise the effort.
  const excerpt = raw.length > 32000 ? raw.slice(0, 16000) + '\n' + raw.slice(-16000) : raw;
  const prose = requestProse(excerpt);
  const sample = prose.length > 6000 ? prose.slice(0, 3000) + '\n' + prose.slice(-3000) : prose;
  const clauses = sample.split(/(?:[.!?]\s+|;\s*|\n+|\b(?:and then|then)\s+|\band\s+(?=(?:audit|design|investigate|review|diagnose|migrate|debug|implement|fix|plan)\b))/i)
    .map(part => part.trim()).filter(Boolean);
  const target = clauses.reduce((rank, part) => Math.max(rank, clauseRank(part, previous, available)),
    hasAttachment || !clauses.length ? medium : low);
  return available.get(nearest(available, target));
}

module.exports = { chooseEffort };
