// Syntax-aware ban-list rules. The source is parsed with tree-sitter, so comments, string/char
// literals, `#include` paths and `#if 0` blocks never count as code. Names are resolved the way a
// reader would: `std::` qualification, `using namespace`, `using std::x`, namespace aliases,
// macros that are actually used, and the student's own declarations (own `sort`, own `vector`).
// No rule here knows any problem or solution: everything comes from the constraint text.

import type { Node, Parser } from 'web-tree-sitter';
import type { EvidenceLine } from '../contracts.js';
import { classifyConstraint, type BanItem } from './ban-list-parser.js';
import { createCppParser } from './cpp-parser.js';

export type HardRuleDecision =
  | {
      readonly decided: true;
      readonly verdict: 'pass' | 'violation';
      readonly evidence: readonly EvidenceLine[];
    }
  | {
      readonly decided: false;
      readonly reason: 'semantic' | 'unsupported' | 'parse_error';
      readonly detail?: string;
    };

interface NameRef {
  readonly parts: readonly string[];
  readonly line: number;
  /** Reached through `.`, `->` or `Type<...>::` — a member, not a free name. */
  readonly member: boolean;
  /** Written with a leading `::`. */
  readonly global: boolean;
  /** Enclosing namespaces/classes; undefined inside a macro body (expansion site unknown). */
  readonly scope: readonly string[] | undefined;
  readonly macro: string | undefined;
}

interface KeywordRef {
  readonly keyword: string;
  readonly line: number;
  readonly macro: string | undefined;
}

interface Declaration {
  readonly name: string;
  readonly scope: readonly string[];
  readonly inClass: boolean;
}

export interface SourceIndex {
  readonly lines: readonly string[];
  readonly refs: readonly NameRef[];
  readonly keywords: readonly KeywordRef[];
  readonly decls: readonly Declaration[];
  readonly directives: readonly (readonly string[])[];
  readonly usingDecls: ReadonlyMap<string, readonly string[]>;
  readonly aliases: ReadonlyMap<string, readonly string[]>;
  readonly macroLines: ReadonlyMap<string, number>;
  readonly usedMacros: ReadonlySet<string>;
  /** Share of the source bytes inside tree-sitter ERROR nodes (0 when the file parsed cleanly). */
  readonly errorShare: number;
}

export interface HardRuleEngine {
  analyze(source: string): SourceIndex;
  decide(index: SourceIndex, items: readonly BanItem[]): HardRuleDecision;
  /** Classify the constraint, then decide it if it is a ban list. */
  check(source: string, constraintText: string): HardRuleDecision;
}

const IDENT_TYPES = new Set([
  'identifier',
  'type_identifier',
  'namespace_identifier',
  'field_identifier'
]);
const MEMBER_ACCESS = new Set(['.', '->', '.*', '->*']);
const OPAQUE_TYPES = new Set([
  'comment',
  'string_literal',
  'raw_string_literal',
  'char_literal',
  'concatenated_string',
  'system_lib_string',
  'preproc_include'
]);
const DECLARATOR_HOLDERS = new Set([
  'declaration',
  'init_declarator',
  'function_declarator',
  'parameter_declaration',
  'optional_parameter_declaration',
  'variadic_parameter_declaration',
  'field_declaration',
  'type_definition',
  'pointer_declarator',
  'reference_declarator',
  'array_declarator',
  'for_range_loop',
  'condition_clause',
  'friend_declaration'
]);
const NAMED_DECLS = new Set([
  'class_specifier',
  'struct_specifier',
  'union_specifier',
  'enum_specifier',
  'enumerator',
  'alias_declaration',
  'concept_definition'
]);
const TYPE_PARAMS = new Set([
  'type_parameter_declaration',
  'optional_type_parameter_declaration',
  'variadic_type_parameter_declaration'
]);
const KEYWORD_LEAF = /^[a-z_]+$/;
const MAX_EVIDENCE = 10;
// Leaves inside an ERROR node are still scanned, so a small local parse error (typically a macro
// used as a statement) cannot hide a banned name. A file that mostly fails to parse is not decided.
const MAX_ERROR_SHARE = 0.2;

interface Leaf {
  readonly type: string;
  readonly text: string;
  readonly line: number;
  readonly isDecl: boolean;
  readonly scope: readonly string[] | undefined;
}

function children(node: Node): Node[] {
  return node.children.filter((c): c is Node => c !== null);
}

function identifierParts(node: Node): string[] {
  const parts: string[] = [];
  const visit = (n: Node): void => {
    if (n.childCount === 0) {
      if (IDENT_TYPES.has(n.type)) parts.push(n.text);
      return;
    }
    for (const c of children(n)) visit(c);
  };
  visit(node);
  return parts;
}

function samePath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((p, i) => p === b[i]);
}

function startsWith(path: readonly string[], prefix: readonly string[]): boolean {
  return prefix.length <= path.length && prefix.every((p, i) => p === path[i]);
}

class Analyzer {
  private readonly declIds = new Set<number>();
  private readonly decls: Declaration[] = [];
  private readonly directives: string[][] = [];
  private readonly usingDecls = new Map<string, string[]>();
  private readonly aliases = new Map<string, string[]>();
  private readonly macroLines = new Map<string, number>();
  private readonly refs: NameRef[] = [];
  private readonly keywords: KeywordRef[] = [];

  constructor(private readonly parser: Parser) {}

  run(source: string): SourceIndex {
    const tree = this.parser.parse(source);
    if (!tree) {
      throw new Error('tree-sitter returned no tree');
    }
    try {
      const leaves: Leaf[] = [];
      this.walk(tree.rootNode, [], false, leaves);
      this.collectRefs(leaves, undefined);
      const usedMacros = this.computeUsedMacros();
      return {
        lines: source.split('\n').map((l) => l.replace(/\r$/, '')),
        refs: this.refs,
        keywords: this.keywords,
        decls: this.decls,
        directives: this.directives,
        usingDecls: this.usingDecls,
        aliases: this.aliases,
        macroLines: this.macroLines,
        usedMacros,
        errorShare: source.length === 0 ? 0 : errorBytes(tree.rootNode) / source.length
      };
    } finally {
      tree.delete();
    }
  }

  private addDecl(nameNode: Node | null, scope: readonly string[], inClass: boolean): void {
    if (!nameNode) return;
    if (nameNode.type === 'qualified_identifier') {
      this.addDecl(nameNode.childForFieldName('name'), scope, inClass);
      return;
    }
    if (nameNode.type === 'structured_binding_declarator') {
      for (const c of children(nameNode)) {
        if (c.type === 'identifier') this.addDecl(c, scope, inClass);
      }
      return;
    }
    if (IDENT_TYPES.has(nameNode.type)) {
      this.declIds.add(nameNode.id);
      this.decls.push({ name: nameNode.text, scope, inClass });
      return;
    }
    const inner = nameNode.childForFieldName('declarator');
    if (inner) this.addDecl(inner, scope, inClass);
  }

  private recordDeclarations(node: Node, scope: readonly string[], inClass: boolean): void {
    if (DECLARATOR_HOLDERS.has(node.type)) {
      for (const d of node.childrenForFieldName('declarator')) {
        this.addDecl(d, scope, inClass || node.type === 'field_declaration');
      }
    }
    if (NAMED_DECLS.has(node.type)) {
      this.addDecl(node.childForFieldName('name'), scope, inClass);
    }
    if (TYPE_PARAMS.has(node.type)) {
      for (const c of children(node)) {
        if (c.type === 'type_identifier') this.addDecl(c, scope, inClass);
      }
    }
  }

  private walk(node: Node, scope: readonly string[], inClass: boolean, leaves: Leaf[]): void {
    if (OPAQUE_TYPES.has(node.type)) return;

    switch (node.type) {
      case 'preproc_if': {
        const condition = node.childForFieldName('condition');
        if (condition?.text.trim() === '0') {
          const alternative = node.childForFieldName('alternative');
          if (alternative) this.walk(alternative, scope, inClass, leaves);
          return;
        }
        break;
      }
      case 'using_declaration': {
        const parts = identifierParts(node);
        const isDirective = children(node).some((c) => c.type === 'namespace');
        if (isDirective) {
          this.directives.push(parts);
        } else {
          const last = parts[parts.length - 1];
          if (last !== undefined) this.usingDecls.set(last, parts);
        }
        return; // naming a function in a using-declaration is not calling it
      }
      case 'namespace_alias_definition': {
        const nameNode = node.childForFieldName('name');
        const parts = identifierParts(node).slice(1);
        if (nameNode) this.aliases.set(nameNode.text, parts);
        return;
      }
      case 'preproc_def':
      case 'preproc_function_def': {
        this.walkMacro(node);
        return;
      }
      case 'namespace_definition': {
        const nameNode = node.childForFieldName('name');
        const parts = nameNode ? identifierParts(nameNode) : [];
        if (nameNode) {
          for (const leaf of children(nameNode).length ? children(nameNode) : [nameNode]) {
            if (IDENT_TYPES.has(leaf.type)) this.addDecl(leaf, scope, inClass);
          }
        }
        const body = node.childForFieldName('body');
        if (body) this.walk(body, [...scope, ...parts], inClass, leaves);
        return;
      }
      case 'class_specifier':
      case 'struct_specifier':
      case 'union_specifier': {
        this.recordDeclarations(node, scope, inClass);
        const nameNode = node.childForFieldName('name');
        const body = node.childForFieldName('body');
        for (const c of children(node)) {
          if (c === body) continue;
          this.walk(c, scope, inClass, leaves);
        }
        if (body) {
          const own = nameNode ? identifierParts(nameNode) : [];
          this.walk(body, [...scope, ...own], true, leaves);
        }
        return;
      }
      case 'function_definition': {
        this.recordDeclarations(node, scope, inClass);
        const declarator = node.childForFieldName('declarator');
        const nameNode = findFunctionName(declarator);
        const qualifier =
          nameNode?.type === 'qualified_identifier' ? identifierParts(nameNode).slice(0, -1) : [];
        const body = node.childForFieldName('body');
        for (const c of children(node)) {
          if (c === body) continue;
          this.walk(c, scope, inClass, leaves);
        }
        if (body) this.walk(body, [...scope, ...qualifier], inClass, leaves);
        return;
      }
      default:
        break;
    }

    this.recordDeclarations(node, scope, inClass);

    if (node.childCount === 0) {
      leaves.push({
        type: node.type,
        text: node.text,
        line: node.startPosition.row + 1,
        isDecl: this.declIds.has(node.id),
        scope
      });
      return;
    }
    for (const c of children(node)) this.walk(c, scope, inClass, leaves);
  }

  private walkMacro(node: Node): void {
    const nameNode = node.childForFieldName('name');
    if (!nameNode) return;
    const name = nameNode.text;
    this.addDecl(nameNode, [], false);
    this.macroLines.set(name, nameNode.startPosition.row + 1);
    const params = node.childForFieldName('parameters');
    if (params) {
      for (const p of children(params)) {
        if (p.type === 'identifier') this.addDecl(p, [], false);
      }
    }
    const value = node.childForFieldName('value');
    if (!value || value.text.trim() === '') return;

    // A macro body is raw text to the outer tree: parse it on its own so comments and strings
    // inside it are still ignored, then shift its lines back to where the body is written.
    const lineOffset = value.startPosition.row;
    const bodyTree = this.parser.parse(value.text);
    if (!bodyTree) return;
    try {
      const leaves: Leaf[] = [];
      const visit = (n: Node): void => {
        if (OPAQUE_TYPES.has(n.type)) return;
        if (n.childCount === 0) {
          leaves.push({
            type: n.type,
            text: n.text,
            line: n.startPosition.row + 1 + lineOffset,
            isDecl: false,
            scope: undefined
          });
          return;
        }
        for (const c of children(n)) visit(c);
      };
      visit(bodyTree.rootNode);
      this.collectRefs(leaves, name);
    } finally {
      bodyTree.delete();
    }
  }

  private collectRefs(leaves: readonly Leaf[], macro: string | undefined): void {
    for (let i = 0; i < leaves.length; i += 1) {
      const leaf = leaves[i];
      if (!leaf) continue;
      const prev = leaves[i - 1];
      const prevPrev = leaves[i - 2];

      if (leaf.type === leaf.text && KEYWORD_LEAF.test(leaf.text)) {
        this.keywords.push({ keyword: leaf.text, line: leaf.line, macro });
        continue;
      }

      let start = i;
      let global = false;
      let member = false;
      if (leaf.type === '::') {
        const next = leaves[i + 1];
        const continuesName =
          prev !== undefined && (IDENT_TYPES.has(prev.type) || prev.type === '>');
        if (!next || !IDENT_TYPES.has(next.type) || continuesName) continue;
        global = true;
        start = i + 1;
      } else if (IDENT_TYPES.has(leaf.type)) {
        if (prev?.type === '::') {
          // `Type<...>::name` — a member of a class template, treated like a member access.
          if (prevPrev?.type !== '>') continue;
          member = true;
        }
        if (prev !== undefined && MEMBER_ACCESS.has(prev.type)) member = true;
      } else {
        continue;
      }

      const first = leaves[start];
      if (!first) continue;
      const parts = [first.text];
      let end = start;
      while (leaves[end + 1]?.type === '::' && IDENT_TYPES.has(leaves[end + 2]?.type ?? '')) {
        const nextLeaf = leaves[end + 2];
        if (!nextLeaf) break;
        parts.push(nextLeaf.text);
        end += 2;
      }
      i = end;
      const last = leaves[end];
      if (first.isDecl || last?.isDecl) continue; // a declaration site, not a use
      this.refs.push({ parts, line: first.line, member, global, scope: first.scope, macro });
    }
  }

  private computeUsedMacros(): Set<string> {
    const used = new Set<string>();
    const queue: string[] = [];
    const mark = (ref: NameRef): void => {
      const name = ref.parts[0];
      if (ref.parts.length === 1 && !ref.member && name !== undefined) {
        if (this.macroLines.has(name) && !used.has(name) && name !== ref.macro) {
          used.add(name);
          queue.push(name);
        }
      }
    };
    for (const ref of this.refs) if (ref.macro === undefined) mark(ref);
    while (queue.length > 0) {
      const current = queue.pop();
      for (const ref of this.refs) if (ref.macro === current) mark(ref);
    }
    return used;
  }
}

function errorBytes(node: Node): number {
  if (!node.hasError) return 0;
  if (node.type === 'ERROR') return node.endIndex - node.startIndex;
  return children(node).reduce((sum, c) => sum + errorBytes(c), 0);
}

function findFunctionName(declarator: Node | null): Node | null {
  let node = declarator;
  while (node) {
    if (node.type === 'function_declarator') return node.childForFieldName('declarator');
    node = node.childForFieldName('declarator');
  }
  return null;
}

function userDeclVisible(
  name: string,
  scope: readonly string[] | undefined,
  index: SourceIndex
): boolean {
  return index.decls.some(
    (d) =>
      d.name === name &&
      (scope === undefined ||
        d.inClass ||
        startsWith(scope, d.scope) ||
        index.directives.some((dir) => samePath(dir, d.scope)))
  );
}

/** The fully qualified paths a free (non-member) name can refer to, or [] if it is the student's own. */
function candidatePaths(ref: NameRef, index: SourceIndex): string[][] {
  let parts = [...ref.parts];
  const head = parts[0];
  if (head === undefined) return [];
  const alias = index.aliases.get(head);
  if (alias) parts = [...alias, ...parts.slice(1)];
  if (parts[0] === 'std' || ref.global) return [parts];
  const first = parts[0];
  if (first === undefined || userDeclVisible(first, ref.scope, index)) return [];

  const candidates: string[][] = [parts];
  const viaUsing = parts.length === 1 ? index.usingDecls.get(first) : undefined;
  if (viaUsing) candidates.push([...viaUsing]);
  for (const dir of index.directives) candidates.push([...dir, ...parts]);
  // An unqualified call that compiles with no declaration of its own came from a library,
  // possibly found by argument-dependent lookup in namespace std.
  if (parts.length === 1) candidates.push(['std', ...parts]);
  return candidates;
}

function refMatches(ref: NameRef, item: BanItem, index: SourceIndex): boolean {
  if (ref.member) {
    const name = ref.parts[0];
    return (
      item.kind === 'bare' &&
      ref.parts.length === 1 &&
      name === item.path[0] &&
      !index.decls.some((d) => d.name === name)
    );
  }
  const candidates = candidatePaths(ref, index);
  if (item.kind === 'bare') {
    return candidates.some(
      (c) => samePath(c, item.path) || (c.length === 2 && c[0] === 'std' && c[1] === item.path[0])
    );
  }
  return candidates.some((c) => startsWith(c, item.path));
}

function decideIndex(index: SourceIndex, items: readonly BanItem[]): HardRuleDecision {
  const lines = new Set<number>();
  const addHit = (line: number, macro: string | undefined): void => {
    if (macro === undefined) {
      lines.add(line);
      return;
    }
    if (!index.usedMacros.has(macro)) return; // a macro nobody expands calls nothing
    lines.add(line);
    let uses = 0;
    for (const ref of index.refs) {
      if (ref.macro === undefined && !ref.member && ref.parts.length === 1) {
        if (ref.parts[0] === macro && uses < 2) {
          lines.add(ref.line);
          uses += 1;
        }
      }
    }
  };

  for (const item of items) {
    if (item.kind === 'keyword') {
      for (const kw of index.keywords) {
        if (kw.keyword === item.raw) addHit(kw.line, kw.macro);
      }
      continue;
    }
    for (const ref of index.refs) {
      if (refMatches(ref, item, index)) addHit(ref.line, ref.macro);
    }
  }

  if (lines.size > 0) {
    const evidence = [...lines]
      .sort((a, b) => a - b)
      .slice(0, MAX_EVIDENCE)
      .map((line) => ({ line, text: index.lines[line - 1] ?? '' }));
    return { decided: true, verdict: 'violation', evidence };
  }
  if (index.errorShare > MAX_ERROR_SHARE) {
    // Nothing found, but most of the file did not parse: do not claim a pass we cannot prove.
    return { decided: false, reason: 'parse_error' };
  }
  return { decided: true, verdict: 'pass', evidence: [] };
}

export async function createHardRuleEngine(): Promise<HardRuleEngine> {
  const parser = await createCppParser();
  const analyze = (source: string): SourceIndex => new Analyzer(parser).run(source);
  return {
    analyze,
    decide: decideIndex,
    check(source, constraintText) {
      const cls = classifyConstraint(constraintText);
      if (cls.kind === 'semantic') return { decided: false, reason: 'semantic' };
      if (cls.kind === 'unsupported') {
        return { decided: false, reason: 'unsupported', detail: cls.reason };
      }
      return decideIndex(analyze(source), cls.items);
    }
  };
}
