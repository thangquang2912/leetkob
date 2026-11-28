import type { ClassDto } from '../types/api';
import { apiRequest } from './apiClient';

export async function listClasses(token: string): Promise<readonly ClassDto[]> {
  const data = await apiRequest<{ classes: readonly ClassDto[] }>('/classes', { token });
  return data.classes;
}

export function createClass(
  token: string,
  input: { readonly name: string; readonly inviteCode: string | null }
): Promise<ClassDto> {
  return apiRequest<ClassDto>('/classes', {
    method: 'POST',
    token,
    body: input
  });
}

export function addClassMember(
  token: string,
  classId: string,
  input: { readonly username: string; readonly role: 'ta' | 'student' }
): Promise<{ classId: string; userId: string; username: string; role: string }> {
  return apiRequest(`/classes/${classId}/members`, {
    method: 'POST',
    token,
    body: input
  });
}
