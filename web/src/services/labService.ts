import type {
  LabConstraintDto,
  LabSummaryDto,
  SandboxTestDto,
  StudentLabDetailDto,
  TaLabDetailDto
} from '../types/api';
import { apiRequest } from './apiClient';

export interface CreateLabInput {
  readonly classId: string;
  readonly title: string;
  readonly statement: string;
  readonly deadline: string | null;
  readonly cpuTimeLimitMs: number;
  readonly memoryLimitMb: number;
  readonly tests: readonly SandboxTestDto[];
  readonly constraints: readonly LabConstraintDto[];
}

export async function listLabs(token: string): Promise<readonly LabSummaryDto[]> {
  const data = await apiRequest<{ labs: readonly LabSummaryDto[] }>('/labs', { token });
  return data.labs;
}

export function createLab(token: string, input: CreateLabInput): Promise<TaLabDetailDto> {
  return apiRequest<TaLabDetailDto>('/labs', {
    method: 'POST',
    token,
    body: input
  });
}

export function getLabForTa(token: string, labId: string): Promise<TaLabDetailDto> {
  return apiRequest<TaLabDetailDto>(`/labs/${labId}`, { token });
}

export function getLabForStudent(token: string, labId: string): Promise<StudentLabDetailDto> {
  return apiRequest<StudentLabDetailDto>(`/labs/${labId}`, { token });
}
