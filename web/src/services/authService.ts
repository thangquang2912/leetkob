import type { LoginResponseDto, UserProfileDto } from '../types/api';
import { apiRequest } from './apiClient';

export function login(username: string, password: string): Promise<LoginResponseDto> {
  return apiRequest<LoginResponseDto>('/auth/login', {
    method: 'POST',
    body: { username, password }
  });
}

export function getMe(token: string): Promise<UserProfileDto> {
  return apiRequest<UserProfileDto>('/auth/me', { token });
}
