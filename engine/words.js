// What counts as a level, and which words smell of trouble.

const LEVELS = {
  FATAL: 'fatal', CRITICAL: 'fatal', CRIT: 'fatal', EMERG: 'fatal', EMERGENCY: 'fatal', ALERT: 'fatal', PANIC: 'fatal', SEVERE: 'error',
  ERROR: 'error', ERR: 'error', FAILURE: 'error', WARN: 'warn', WARNING: 'warn', NOTICE: 'info', INFO: 'info', INFORMATION: 'info',
  LOG: 'info', DETAIL: 'info', HINT: 'info', STATEMENT: 'info',
  DEBUG: 'debug', TRACE: 'debug', VERBOSE: 'debug', FINE: 'debug', FINER: 'debug', FINEST: 'debug', DISPLAY: 'info',
};
const LETTER = { F: 'fatal', A: 'fatal', E: 'error', W: 'warn', I: 'info', D: 'debug', V: 'debug' };

const UPPER = /(?<![\w./-])(FATAL|CRITICAL|CRIT|EMERG(?:ENCY)?|ALERT|PANIC|SEVERE|ERROR|ERR|WARN(?:ING)?|NOTICE|INFO|DEBUG|TRACE|VERBOSE|FINE(?:R|ST)?|LOG|DETAIL|HINT|STATEMENT)(?![\w/-])/;
const FIELD = /\b(?:level|lvl|severity)["']?[=:] ?["']?(fatal|critical|crit|emerg|alert|panic|error|err|warn(?:ing)?|notice|info|debug|trace)\b/i;
const MARKED = /(?:^\s*\[?|[[(<|]|##\[|: ?)(fatal|critical|crit|emerg|alert|panic|error|err|warn(?:ing)?|notice|info|debug|trace|verbose|display)(?=[\]>)|:,"']|\s*[:\]|]|$)/i;
const ANDROID = /^\s*(?:<num>|\d+)\s+(?:<num>|\d+)\s+([VDIWEFA])\s/;
const KLOG = /^([IWEF])\s+(?:<num>|\d+)\s/;
const NUMERIC = { 10: 'debug', 20: 'debug', 30: 'info', 40: 'warn', 50: 'error', 60: 'fatal' }; // bunyan, pino

export function levelOf(text) {
  const head = text.length > 160 ? text.slice(0, 160) : text;
  let m = FIELD.exec(head);
  if (m) return LEVELS[m[1].toUpperCase()];
  m = UPPER.exec(head);
  if (m) return LEVELS[m[1]];
  m = ANDROID.exec(head) ?? KLOG.exec(head);
  if (m) return LETTER[m[1]];
  m = MARKED.exec(head);
  return m ? LEVELS[m[1].toUpperCase()] : null;
}

export function levelOfField(value) {
  if (typeof value === 'number') return NUMERIC[value] ?? null;
  return LEVELS[String(value).toUpperCase()] ?? LETTER[value] ?? null;
}

const STRONG = /\b(?:panic|fatal|seg(?:mentation )?fault|sigsegv|sigkill|sigabrt|core dumped|oom|oomkilled|out ?of ?memory|corrupt(?:ed|ion)?|dead ?lock(?:ed)?|no space left|crash(?:ed|ing|loopbackoff)?|abort(?:ed|ing)?|traceback|exceptions?|[a-z]+exception|[a-z]+error|unreachable|refused|denied|killed|undefined reference|assert(?:ion)?(?: failed)?)\b/i;
const MEDIUM = /\b(?:errors?|err|fail(?:ed|ure|ures|s|ing)?|time(?:d)? ?out|timeouts?|expired|reject(?:ed|ing|ion)?|invalid|not found|missing|unable|cannot|can't|could ?n[o']t|lost|disconnect(?:ed)?|dropp(?:ed|ing)|exceed(?:ed|s)?|unhealthy|mismatch(?:ed)?|conflicts?|unauthori[sz]ed|forbidden|unexpected(?:ly)?|broken|bad|illegal|violat(?:es|ed|ion)|exhausted|e[a-z]*(?:refused|reset|timedout|notfound|acces|noent)|enoent|eacces|enospc|rollback|rolled back)\b/i;
const MILD = /\b(?:warn(?:ing)?s?|retry(?:ing)?|retries|fall(?:ing)? ?back|degraded|throttl(?:ed|ing)|slow(?:ly)?|stale|skip(?:ped|ping)?|deprecated|ignor(?:ed|ing)|evict(?:ed|ing|ion)?|unknown|unsupported|dis(?:abled|carded)|stopp(?:ed|ing)|shut(?:ting)? ?down|terminat(?:ed|ing)|exit(?:ed|ing)?|read-?only|suspend(?:ed)?|pressure|full|lag(?:ging)?|behind|skew|drift)\b/i;
const HARMLESS = /\b(?:no|0|zero|without(?: any)?) (?:\w+ )?(?:errors?|failures?|warnings?|problems?|conflicts?)\b|\b(?:errors?|failed|failures?|warnings?)["']?[=:] ?"?0\b/gi;

// 0 (nothing), 1 (mild) to 3 (strong)
export function troubleIn(text) {
  const t = (text.length > 2000 ? text.slice(0, 2000) : text).replace(HARMLESS, '').replace(/([a-z])(?=[A-Z])/g, '$1 ').replace(/_/g, ' ');
  if (STRONG.test(t) || STRONG.test(text.replace(HARMLESS, ''))) return 3;
  if (MEDIUM.test(t)) return 2;
  return MILD.test(t) ? 1 : 0;
}

// Words that carry the meaning of a line: two lines that differ in one of these are never the same message.
const OUTCOME = new Set(('ok okay pass passed fail failed failure success succeeded successful successfully error errors warning warn info debug '
  + 'fatal start started starting stop stopped stopping up down open opened opening close closed closing connect connected disconnected '
  + 'accept accepted reject rejected refused denied granted allow allowed block blocked enable enabled disable disabled enter entered leave left exit exited '
  + 'begin began end ended finish finished complete completed create created creating delete deleted deleting remove removed add added true false yes no on off '
  + 'healthy unhealthy ready lost found missing expired valid invalid hit miss timeout retry cancelled canceled aborted killed crashed '
  + 'paused resumed resume pause spawned destroyed startup shutdown startup, shutdown, get post put patch head options joined quit online offline online. active inactive commit committed rollback send sent receive received sending receiving upload uploaded download downloaded '
  + 'increase increased decrease decreased acquire acquired release released login logout').split(' '));

export function isOutcome(word) {
  return OUTCOME.has(word) || OUTCOME.has(word.toLowerCase().replace(/^\W+|\W+$/g, ''));
}
