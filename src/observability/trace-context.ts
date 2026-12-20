import {
  context,
  isSpanContextValid,
  trace,
  type Context,
  type TextMapGetter,
  type TextMapSetter
} from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';

const propagator = new W3CTraceContextPropagator();

const carrierSetter: TextMapSetter<Record<string, string>> = {
  set(carrier, key, value) {
    carrier[key] = value;
  }
};

const carrierGetter: TextMapGetter<Record<string, string>> = {
  keys(carrier) {
    return Object.keys(carrier);
  },
  get(carrier, key) {
    return carrier[key];
  }
};

/** Returns a W3C `traceparent` header for the active span context, if valid. */
export function injectTraceparent(ctx: Context = context.active()): string | undefined {
  const carrier: Record<string, string> = {};
  propagator.inject(ctx, carrier, carrierSetter);
  const value = carrier['traceparent'];
  return value !== undefined && value !== '' ? value : undefined;
}

/** Restores a parent Context from a stored W3C `traceparent` string. */
export function extractTraceContext(
  traceparent: string | undefined,
  baseCtx: Context = context.active()
): Context {
  if (traceparent === undefined || traceparent.trim() === '') {
    return baseCtx;
  }
  return propagator.extract(baseCtx, { traceparent: traceparent.trim() }, carrierGetter);
}

/** Returns the active span's 32-hex trace ID when a valid span context is present. */
export function activeTraceId(ctx: Context = context.active()): string | undefined {
  const spanContext = trace.getSpanContext(ctx);
  if (!spanContext || !isSpanContextValid(spanContext)) {
    return undefined;
  }
  return spanContext.traceId;
}
