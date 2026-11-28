import type { ProblemSlug } from '../utils/errors.js';

export type ServiceResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly slug: ProblemSlug; readonly detail: string };
