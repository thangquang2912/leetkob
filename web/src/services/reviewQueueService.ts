import type { EvidenceLineDto, ReviewQueuePageDto } from '../types/api';
import { apiRequest } from './apiClient';

export function getReviewQueue(
  token: string,
  labId: string,
  page = 1,
  pageSize = 100
): Promise<ReviewQueuePageDto> {
  return apiRequest<ReviewQueuePageDto>(
    `/labs/${labId}/review-queue?page=${page}&pageSize=${pageSize}`,
    { token }
  );
}

export function submitReviewDecision(
  token: string,
  labId: string,
  reviewId: string,
  input: {
    readonly verdict: 'pass' | 'violation';
    readonly evidence: readonly EvidenceLineDto[];
    readonly note: string;
  }
): Promise<{ reviewId: string; status: string; taVerdict: string }> {
  return apiRequest(`/labs/${labId}/review-queue/${reviewId}/decision`, {
    method: 'POST',
    token,
    body: input
  });
}

export function publishLab(
  token: string,
  labId: string
): Promise<{ labId: string; publishedAt: string }> {
  return apiRequest(`/labs/${labId}/publish`, {
    method: 'POST',
    token,
    body: {}
  });
}
