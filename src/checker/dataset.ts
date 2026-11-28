// Reads a dataset folder in the layout of the published dev set (and of the held-out set):
//   problems/<id>/statement.md, problems/<id>/constraints.json, solutions/<id>/<sNN>.cpp
// Nothing else is needed: no per-problem configuration exists.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LabConstraintSpec } from '../contracts.js';

export interface DatasetProblem {
  readonly id: string;
  readonly statement: string;
  readonly constraints: readonly LabConstraintSpec[];
  readonly solutions: readonly { readonly id: string; readonly source: string }[];
}

function parseConstraints(raw: unknown, file: string): LabConstraintSpec[] {
  if (!Array.isArray(raw)) throw new Error(`${file}: expected a JSON array`);
  return (raw as unknown[]).map((item, i) => {
    const c = item as { id?: unknown; text?: unknown; deduction?: unknown };
    if (typeof c.id !== 'string' || typeof c.text !== 'string') {
      throw new Error(`${file}[${String(i)}]: id and text must be strings`);
    }
    return { id: c.id, text: c.text, deduction: typeof c.deduction === 'number' ? c.deduction : 0 };
  });
}

export function readDataset(root: string): DatasetProblem[] {
  const problemsDir = join(root, 'problems');
  if (!existsSync(problemsDir)) throw new Error(`no problems/ folder in ${root}`);
  const problems: DatasetProblem[] = [];
  for (const id of readdirSync(problemsDir).sort()) {
    const dir = join(problemsDir, id);
    const constraintsFile = join(dir, 'constraints.json');
    if (!existsSync(constraintsFile)) continue;
    const statementFile = join(dir, 'statement.md');
    const statement = existsSync(statementFile) ? readFileSync(statementFile, 'utf8') : '';
    const constraints = parseConstraints(
      JSON.parse(readFileSync(constraintsFile, 'utf8')) as unknown,
      constraintsFile
    );
    const solDir = join(root, 'solutions', id);
    const solutions = existsSync(solDir)
      ? readdirSync(solDir)
          .filter((f) => f.endsWith('.cpp'))
          .sort()
          .map((f) => ({
            id: `${id}/${f.slice(0, -'.cpp'.length)}`,
            source: readFileSync(join(solDir, f), 'utf8')
          }))
      : [];
    problems.push({ id, statement, constraints, solutions });
  }
  return problems;
}
