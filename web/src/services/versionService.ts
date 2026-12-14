import type { VersionInfoDto } from '../types/api';
import { apiRequest } from './apiClient';

export function getVersion(): Promise<VersionInfoDto> {
  return apiRequest<VersionInfoDto>('/version');
}
