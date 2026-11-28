// Classifies a TA constraint. The class brief fixes one rule for every problem, including the
// held-out set: a constraint whose text starts with "Do not use" or "Do not call" is a ban list,
// and every banned name is written in backticks. Everything else is semantic and goes to the model.

export type BanItemKind = 'keyword' | 'qualified' | 'bare';

export interface BanItem {
  /** The name exactly as written between backticks (trimmed). */
  readonly raw: string;
  readonly kind: BanItemKind;
  /** Name split on `::`, without a leading global `::`. Keywords hold a single element. */
  readonly path: readonly string[];
}

export type ConstraintClass =
  | { readonly kind: 'ban-list'; readonly items: readonly BanItem[] }
  | { readonly kind: 'semantic' }
  | { readonly kind: 'unsupported'; readonly reason: string };

const BAN_LIST_PREFIX = /^\s*do not (?:use|call)\b/i;
const BACKTICKED = /`([^`]+)`/g;
const IDENTIFIER_PATH = /^(?:::)?[A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*$/;

// C++ keywords a syntax tree exposes as their own leaf type, so a keyword ban is a node-type check.
const CPP_KEYWORDS: ReadonlySet<string> = new Set([
  'asm',
  'break',
  'case',
  'catch',
  'co_await',
  'co_return',
  'co_yield',
  'const_cast',
  'continue',
  'default',
  'delete',
  'do',
  'dynamic_cast',
  'else',
  'for',
  'goto',
  'if',
  'new',
  'reinterpret_cast',
  'return',
  'static_cast',
  'switch',
  'throw',
  'try',
  'typeid',
  'while'
]);

function classifyName(raw: string): BanItem | undefined {
  // `std::sort()` and `std::sort` name the same thing.
  const name = raw.replace(/\(\s*\)$/, '').trim();
  if (CPP_KEYWORDS.has(name)) {
    return { raw: name, kind: 'keyword', path: [name] };
  }
  if (!IDENTIFIER_PATH.test(name)) {
    return undefined;
  }
  const path = name.replace(/^::/, '').split('::');
  return { raw: name, kind: path.length > 1 ? 'qualified' : 'bare', path };
}

export function classifyConstraint(text: string): ConstraintClass {
  if (!BAN_LIST_PREFIX.test(text)) {
    return { kind: 'semantic' };
  }
  const raws = [...text.matchAll(BACKTICKED)].map((m) => (m[1] ?? '').trim());
  if (raws.length === 0) {
    return { kind: 'unsupported', reason: 'ban list without backticked names' };
  }
  const items: BanItem[] = [];
  const seen = new Set<string>();
  for (const raw of raws) {
    const item = classifyName(raw);
    if (!item) {
      return { kind: 'unsupported', reason: `cannot classify banned name \`${raw}\`` };
    }
    if (!seen.has(item.raw)) {
      seen.add(item.raw);
      items.push(item);
    }
  }
  return { kind: 'ban-list', items };
}
