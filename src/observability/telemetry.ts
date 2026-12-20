import { metrics, trace, type Meter, type Tracer } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { BatchSpanProcessor, NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';
import type { ServiceName } from './logger.js';
import { createHistogramViews } from './metrics.js';

export const INSTRUMENTATION_SCOPE = 'leetkob';
const DEFAULT_METRIC_EXPORT_INTERVAL_MS = 15_000;
const SHUTDOWN_TIMEOUT_MS = 5_000;

export interface TelemetryOptions {
  readonly serviceName: ServiceName;
  readonly endpoint?: string | undefined;
  readonly metricExportIntervalMs?: number;
}

export interface TelemetryHandle {
  readonly enabled: boolean;
  readonly tracer: Tracer;
  readonly meter: Meter;
  shutdown(): Promise<void>;
}

function normalizeEndpoint(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim().replace(/\/+$/, '');
  return trimmed === '' ? undefined : trimmed;
}

async function withTimeout(promise: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function getTracer(): Tracer {
  return trace.getTracer(INSTRUMENTATION_SCOPE);
}

export function getMeter(): Meter {
  return metrics.getMeter(INSTRUMENTATION_SCOPE);
}

/**
 * Initializes manual OpenTelemetry tracing and metrics using OTLP/HTTP.
 * When `OTEL_EXPORTER_OTLP_ENDPOINT` is unset, no exporters or background timers are created,
 * keeping unit tests and CI completely offline.
 */
export function initTelemetry(options: TelemetryOptions): TelemetryHandle {
  const endpoint = normalizeEndpoint(
    options.endpoint ?? process.env['OTEL_EXPORTER_OTLP_ENDPOINT']
  );
  if (endpoint === undefined) {
    return {
      enabled: false,
      tracer: getTracer(),
      meter: getMeter(),
      shutdown: async () => {
        await Promise.resolve();
      }
    };
  }

  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: options.serviceName
  });

  const traceExporter = new OTLPTraceExporter({ url: `${endpoint}/v1/traces` });
  const tracerProvider = new NodeTracerProvider({
    resource,
    spanProcessors: [new BatchSpanProcessor(traceExporter)]
  });
  tracerProvider.register({
    contextManager: new AsyncLocalStorageContextManager().enable(),
    propagator: new W3CTraceContextPropagator()
  });

  const metricExporter = new OTLPMetricExporter({ url: `${endpoint}/v1/metrics` });
  const metricReader = new PeriodicExportingMetricReader({
    exporter: metricExporter,
    exportIntervalMillis: options.metricExportIntervalMs ?? DEFAULT_METRIC_EXPORT_INTERVAL_MS
  });
  const meterProvider = new MeterProvider({
    resource,
    readers: [metricReader],
    views: createHistogramViews()
  });
  metrics.setGlobalMeterProvider(meterProvider);

  return {
    enabled: true,
    tracer: tracerProvider.getTracer(INSTRUMENTATION_SCOPE),
    meter: meterProvider.getMeter(INSTRUMENTATION_SCOPE),
    async shutdown(): Promise<void> {
      const flushAndClose = Promise.allSettled([
        tracerProvider.forceFlush().then(() => tracerProvider.shutdown()),
        meterProvider.forceFlush().then(() => meterProvider.shutdown())
      ]).then(() => undefined);
      await withTimeout(flushAndClose, SHUTDOWN_TIMEOUT_MS);
    }
  };
}
