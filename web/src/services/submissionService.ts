import type { StudentSubmissionDto, TaSubmissionDto } from '../types/api';
import { apiRequest } from './apiClient';

export function submitSolution(
  token: string,
  labId: string,
  sourceCode: string
): Promise<{ submissionId: string; jobId: string; status: 'queued'; submittedAt: string }> {
  return apiRequest(`/labs/${labId}/submissions`, {
    method: 'POST',
    token,
    body: { sourceCode }
  });
}

export async function listStudentSubmissions(
  token: string,
  labId: string
): Promise<readonly StudentSubmissionDto[]> {
  const data = await apiRequest<{ submissions: readonly StudentSubmissionDto[] }>(
    `/labs/${labId}/submissions`,
    { token }
  );
  return data.submissions;
}

export async function listTaSubmissions(
  token: string,
  labId: string
): Promise<readonly TaSubmissionDto[]> {
  const data = await apiRequest<{ submissions: readonly TaSubmissionDto[] }>(
    `/labs/${labId}/submissions`,
    { token }
  );
  return data.submissions;
}
