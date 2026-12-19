import type { AppealDto, LabAppealDto } from '../types/api';
import { apiRequest } from './apiClient';

export function openAppeal(
  token: string,
  submissionId: string,
  input: { readonly constraintId: string; readonly message: string }
): Promise<AppealDto> {
  return apiRequest(`/submissions/${submissionId}/appeals`, { method: 'POST', token, body: input });
}

export async function listLabAppeals(
  token: string,
  labId: string
): Promise<readonly LabAppealDto[]> {
  const data = await apiRequest<{ appeals: readonly LabAppealDto[] }>(`/labs/${labId}/appeals`, {
    token
  });
  return data.appeals;
}

export function decideAppeal(
  token: string,
  appealId: string,
  input: { readonly decision: 'accept' | 'reject'; readonly reason: string }
): Promise<AppealDto> {
  return apiRequest(`/appeals/${appealId}/decision`, { method: 'POST', token, body: input });
}

export function reopenAppeal(token: string, appealId: string, reason: string): Promise<AppealDto> {
  return apiRequest(`/appeals/${appealId}/reopen`, { method: 'POST', token, body: { reason } });
}
