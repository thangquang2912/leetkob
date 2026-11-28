import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Language, Parser } from 'web-tree-sitter';

// The C++ grammar is vendored as WASM (assets/grammars, see its README) so the checker image needs
// no native build and opens no network connection. The path works from src/ and from dist/.
const GRAMMAR_PATH = fileURLToPath(
  new URL('../../assets/grammars/tree-sitter-cpp.wasm', import.meta.url)
);

let languagePromise: Promise<Language> | undefined;

async function loadLanguage(): Promise<Language> {
  await Parser.init();
  return Language.load(readFileSync(GRAMMAR_PATH));
}

export async function createCppParser(): Promise<Parser> {
  languagePromise ??= loadLanguage();
  const language = await languagePromise;
  const parser = new Parser();
  parser.setLanguage(language);
  return parser;
}
