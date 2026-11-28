// Prepares a submission for the model: every comment is removed and the contents of every string
// literal are blanked, so a student's name, ID or an injected instruction never reaches the
// prompt. Line breaks are preserved one for one, so line N of the stripped code is line N of the
// original and evidence can be mapped back. Comments inside macro bodies are handled too.

import type { Node, Parser } from 'web-tree-sitter';
import { createCppParser } from './cpp-parser.js';

export interface CodeStripper {
  strip(source: string): string;
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

const RAW_STRING = /^([A-Za-z0-9]*R"([^(]*)\()([\s\S]*)(\)\2")$/;
const PLAIN_STRING = /^([A-Za-z0-9]*")([\s\S]*)(")$/;

function newlinesOf(text: string): string {
  return '\n'.repeat(text.split('\n').length - 1);
}

function blankLiteral(text: string): string | undefined {
  const raw = RAW_STRING.exec(text);
  if (raw) return `${raw[1] ?? ''}${newlinesOf(raw[3] ?? '')}${raw[4] ?? ''}`;
  const plain = PLAIN_STRING.exec(text);
  if (plain) return `${plain[1] ?? ''}${newlinesOf(plain[2] ?? '')}${plain[3] ?? ''}`;
  return undefined;
}

function collectEdits(parser: Parser, text: string, base: number, edits: Edit[]): void {
  const tree = parser.parse(text);
  if (!tree) return;
  try {
    const visit = (node: Node): void => {
      if (node.type === 'comment') {
        // An inline comment between two blanks would leave a double blank: drop the one after it.
        let end = node.endIndex;
        const before = text[node.startIndex - 1];
        if (before === ' ' || before === '\t') {
          while (text[end] === ' ' || text[end] === '\t') end += 1;
        }
        edits.push({
          start: base + node.startIndex,
          end: base + end,
          replacement: newlinesOf(node.text)
        });
        return;
      }
      if (node.type === 'string_literal' || node.type === 'raw_string_literal') {
        const replacement = blankLiteral(node.text);
        if (replacement !== undefined) {
          edits.push({ start: base + node.startIndex, end: base + node.endIndex, replacement });
        }
        return;
      }
      if (node.type === 'preproc_arg') {
        // Macro bodies are raw text to the outer tree: strip them as code of their own.
        collectEdits(parser, node.text, base + node.startIndex, edits);
        return;
      }
      for (const child of node.children) {
        if (child) visit(child);
      }
    };
    visit(tree.rootNode);
  } finally {
    tree.delete();
  }
}

export function stripWithParser(parser: Parser, source: string): string {
  const normalized = source.replace(/\r\n?/g, '\n');
  const edits: Edit[] = [];
  collectEdits(parser, normalized, 0, edits);
  edits.sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const edit of edits) {
    if (edit.start < cursor) continue; // nested inside an edit already applied
    out += normalized.slice(cursor, edit.start) + edit.replacement;
    cursor = edit.end;
  }
  out += normalized.slice(cursor);
  return out
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n');
}

export async function createCodeStripper(): Promise<CodeStripper> {
  const parser = await createCppParser();
  return { strip: (source) => stripWithParser(parser, source) };
}
