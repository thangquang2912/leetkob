import type { AppealAction, AppealRecord, AppealStatus } from '../db/sqlite-store.js';

export interface AppealEventDto {
  readonly action: AppealAction;
  readonly actor: string;
  readonly reason: string;
  readonly createdAt: string;
}

export interface AppealDecisionDto {
  readonly decidedBy: string;
  readonly decidedAt: string;
  readonly reason: string;
}

export interface AppealDto {
  readonly appealId: string;
  readonly constraintId: string;
  readonly status: AppealStatus;
  readonly message: string;
  readonly createdAt: string;
  readonly decision: AppealDecisionDto | null;
  readonly events: readonly AppealEventDto[];
}

export function toAppealDto(record: AppealRecord): AppealDto {
  // Every status change adds an event, so a decided appeal's last event is its decision.
  const last = record.status === 'open' ? undefined : record.events.at(-1);
  return {
    appealId: record.appealId,
    constraintId: record.constraintId,
    status: record.status,
    message: record.message,
    createdAt: record.createdAt,
    decision: last
      ? { decidedBy: last.actorName, decidedAt: last.createdAt, reason: last.reason }
      : null,
    events: record.events.map((e) => ({
      action: e.action,
      actor: e.actorName,
      reason: e.reason,
      createdAt: e.createdAt
    }))
  };
}
