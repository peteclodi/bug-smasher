import { redactHeaders, redactPii, redactUrl } from '@bug-smasher/shared/core';
import type { NetworkLogEntry } from '@bug-smasher/shared/core';
import { RingBuffer } from './ring-buffer.js';

export interface NetworkCaptureOptions {
  maxEntries?: number;
  ignoreUrlPrefixes?: readonly string[];
  capturePerformanceResources?: boolean;
}

interface XhrMetadata {
  method: string;
  url: string;
  requestHeaders: Record<string, string>;
  startedAt: number;
}

const DEFAULT_MAX_NETWORK_ENTRIES = 200;

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function normalizeHeaders(headers?: HeadersInit): Record<string, string> | undefined {
  if (!headers) {
    return undefined;
  }
  const out: Record<string, string> = {};
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    headers.forEach((value, key) => {
      out[key] = value;
    });
  } else if (Array.isArray(headers)) {
    for (const pair of headers) {
      const key = pair[0];
      const value = pair[1];
      if (typeof key === 'string' && typeof value === 'string') {
        out[key] = value;
      }
    }
  } else {
    for (const [key, value] of Object.entries(headers)) {
      if (typeof value === 'string') {
        out[key] = value;
      }
    }
  }
  return Object.keys(out).length > 0 ? redactHeaders(out) : undefined;
}

function parseRawResponseHeaders(raw: string): Record<string, string> | undefined {
  if (!raw || raw.trim().length === 0) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const colonIndex = line.indexOf(':');
    if (colonIndex > 0) {
      const key = line.slice(0, colonIndex).trim();
      const value = line.slice(colonIndex + 1).trim();
      if (key.length > 0) {
        out[key] = value;
      }
    }
  }
  return Object.keys(out).length > 0 ? redactHeaders(out) : undefined;
}

function resolveFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  return input.url;
}

function resolveFetchMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) {
    return init.method.toUpperCase();
  }
  if (typeof Request !== 'undefined' && input instanceof Request && input.method) {
    return input.method.toUpperCase();
  }
  return 'GET';
}

export class NetworkCapture {
  private readonly buffer: RingBuffer<NetworkLogEntry>;
  private readonly ignoreUrlPrefixes: string[];
  private readonly capturePerformanceResources: boolean;
  private originalFetch: typeof fetch | null = null;
  private originalXhrOpen: typeof XMLHttpRequest.prototype.open | null = null;
  private originalXhrSend: typeof XMLHttpRequest.prototype.send | null = null;
  private originalXhrSetRequestHeader: typeof XMLHttpRequest.prototype.setRequestHeader | null =
    null;
  private performanceObserver: PerformanceObserver | null = null;
  private readonly xhrMetadata = new WeakMap<XMLHttpRequest, XhrMetadata>();
  private installed = false;

  public constructor(options: NetworkCaptureOptions = {}) {
    this.buffer = new RingBuffer<NetworkLogEntry>(
      options.maxEntries ?? DEFAULT_MAX_NETWORK_ENTRIES,
    );
    this.ignoreUrlPrefixes = [...(options.ignoreUrlPrefixes ?? [])];
    this.capturePerformanceResources = options.capturePerformanceResources ?? false;
  }

  public addIgnoredUrlPrefix(prefix: string): void {
    if (prefix.length > 0 && !this.ignoreUrlPrefixes.includes(prefix)) {
      this.ignoreUrlPrefixes.push(prefix);
    }
  }

  private shouldIgnore(rawUrl: string): boolean {
    return this.ignoreUrlPrefixes.some((prefix) => prefix.length > 0 && rawUrl.startsWith(prefix));
  }

  public install(): void {
    if (this.installed) {
      return;
    }
    this.installed = true;

    this.installFetchHook();
    this.installXhrHook();
    if (this.capturePerformanceResources) {
      this.installPerformanceObserver();
    }
  }

  private installFetchHook(): void {
    if (typeof globalThis.fetch !== 'function') {
      return;
    }
    const originalFetch = globalThis.fetch.bind(globalThis);
    this.originalFetch = globalThis.fetch;

    const wrappedFetch: typeof fetch = async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> => {
      const rawUrl = resolveFetchUrl(input);
      if (this.shouldIgnore(rawUrl)) {
        return originalFetch(input, init);
      }
      const method = resolveFetchMethod(input, init);
      const requestHeaders =
        normalizeHeaders(init?.headers) ??
        (typeof Request !== 'undefined' && input instanceof Request
          ? normalizeHeaders(input.headers)
          : undefined);
      const startedAt = nowMs();

      try {
        const response = await originalFetch(input, init);
        const durationMs = Math.max(0, Math.round((nowMs() - startedAt) * 100) / 100);
        const responseHeaders =
          response.headers && typeof response.headers.forEach === 'function'
            ? normalizeHeaders(response.headers)
            : undefined;
        this.record({
          timestamp: new Date().toISOString(),
          method,
          url: rawUrl,
          status: typeof response.status === 'number' ? response.status : 0,
          durationMs,
          requestHeaders,
          responseHeaders,
        });
        return response;
      } catch (error: unknown) {
        const durationMs = Math.max(0, Math.round((nowMs() - startedAt) * 100) / 100);
        const errorMessage = error instanceof Error ? error.message : String(error);
        this.record({
          timestamp: new Date().toISOString(),
          method,
          url: rawUrl,
          status: 0,
          durationMs,
          requestHeaders,
          errorMessage,
        });
        throw error;
      }
    };

    globalThis.fetch = wrappedFetch;
  }

  private installXhrHook(): void {
    if (typeof XMLHttpRequest === 'undefined') {
      return;
    }
    const proto = XMLHttpRequest.prototype;
    this.originalXhrOpen = proto.open;
    this.originalXhrSend = proto.send;
    this.originalXhrSetRequestHeader = proto.setRequestHeader;

    const xhrMetadata = this.xhrMetadata;
    const shouldIgnore = (rawUrl: string): boolean => this.shouldIgnore(rawUrl);
    const recordEntry = (entry: NetworkLogEntry): void => this.record(entry);
    const origOpen = this.originalXhrOpen;
    const origSend = this.originalXhrSend;
    const origSetHeader = this.originalXhrSetRequestHeader;

    proto.open = function wrappedOpen(
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      async?: boolean,
      username?: string | null,
      password?: string | null,
    ): void {
      xhrMetadata.set(this, {
        method: method.toUpperCase(),
        url: typeof url === 'string' ? url : url.toString(),
        requestHeaders: {},
        startedAt: nowMs(),
      });
      if (async === undefined) {
        origOpen.call(this, method, url, true);
      } else {
        origOpen.call(this, method, url, async, username ?? null, password ?? null);
      }
    };

    proto.setRequestHeader = function wrappedSetRequestHeader(
      this: XMLHttpRequest,
      name: string,
      value: string,
    ): void {
      const meta = xhrMetadata.get(this);
      if (meta) {
        meta.requestHeaders[name] = value;
      }
      origSetHeader.call(this, name, value);
    };

    proto.send = function wrappedSend(
      this: XMLHttpRequest,
      body?: Document | XMLHttpRequestBodyInit | null,
    ): void {
      const meta = xhrMetadata.get(this);
      if (meta && !shouldIgnore(meta.url)) {
        meta.startedAt = nowMs();
        const finalize = (errorMessage?: string): void => {
          const durationMs = Math.max(0, Math.round((nowMs() - meta.startedAt) * 100) / 100);
          let responseHeaders: Record<string, string> | undefined;
          try {
            responseHeaders = parseRawResponseHeaders(this.getAllResponseHeaders());
          } catch {
            responseHeaders = undefined;
          }
          recordEntry({
            timestamp: new Date().toISOString(),
            method: meta.method,
            url: meta.url,
            status: typeof this.status === 'number' ? this.status : 0,
            durationMs,
            requestHeaders:
              Object.keys(meta.requestHeaders).length > 0
                ? redactHeaders(meta.requestHeaders)
                : undefined,
            responseHeaders,
            errorMessage,
          });
        };

        this.addEventListener('load', () => finalize(), { once: true });
        this.addEventListener('error', () => finalize('XMLHttpRequest network error'), {
          once: true,
        });
        this.addEventListener('abort', () => finalize('XMLHttpRequest aborted'), { once: true });
        this.addEventListener('timeout', () => finalize('XMLHttpRequest timed out'), {
          once: true,
        });
      }
      origSend.call(this, body ?? null);
    };
  }

  private installPerformanceObserver(): void {
    if (typeof PerformanceObserver === 'undefined') {
      return;
    }
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.entryType !== 'resource') {
            continue;
          }
          const resource = entry as PerformanceResourceTiming;
          if (
            resource.initiatorType === 'fetch' ||
            resource.initiatorType === 'xmlhttprequest' ||
            this.shouldIgnore(resource.name)
          ) {
            continue;
          }
          const status =
            'responseStatus' in resource && typeof resource.responseStatus === 'number'
              ? resource.responseStatus
              : 200;
          this.record({
            timestamp: new Date().toISOString(),
            method: 'GET',
            url: resource.name,
            status,
            durationMs: Math.max(0, Math.round(resource.duration * 100) / 100),
          });
        }
      });
      observer.observe({ type: 'resource', buffered: false });
      this.performanceObserver = observer;
    } catch {
      this.performanceObserver = null;
    }
  }

  public record(entry: NetworkLogEntry): void {
    const cleanUrl = redactUrl(entry.url).slice(0, 2048);
    const sanitized: NetworkLogEntry = {
      timestamp: entry.timestamp,
      method: entry.method.toUpperCase().slice(0, 16) || 'GET',
      url: cleanUrl || '/',
      status: Math.min(599, Math.max(0, Math.trunc(entry.status))),
      durationMs: Math.max(0, entry.durationMs),
    };
    if (entry.requestHeaders && Object.keys(entry.requestHeaders).length > 0) {
      sanitized.requestHeaders = redactHeaders(entry.requestHeaders);
    }
    if (entry.responseHeaders && Object.keys(entry.responseHeaders).length > 0) {
      sanitized.responseHeaders = redactHeaders(entry.responseHeaders);
    }
    if (entry.errorMessage && entry.errorMessage.length > 0) {
      sanitized.errorMessage = redactPii(entry.errorMessage).slice(0, 2048);
    }
    this.buffer.push(sanitized);
  }

  public getEntries(): NetworkLogEntry[] {
    return this.buffer.toArray();
  }

  public clear(): void {
    this.buffer.clear();
  }

  public dispose(): void {
    if (!this.installed) {
      return;
    }
    this.installed = false;

    if (this.originalFetch !== null) {
      globalThis.fetch = this.originalFetch;
      this.originalFetch = null;
    }

    if (typeof XMLHttpRequest !== 'undefined') {
      const proto = XMLHttpRequest.prototype;
      if (this.originalXhrOpen !== null) {
        proto.open = this.originalXhrOpen;
        this.originalXhrOpen = null;
      }
      if (this.originalXhrSend !== null) {
        proto.send = this.originalXhrSend;
        this.originalXhrSend = null;
      }
      if (this.originalXhrSetRequestHeader !== null) {
        proto.setRequestHeader = this.originalXhrSetRequestHeader;
        this.originalXhrSetRequestHeader = null;
      }
    }

    if (this.performanceObserver !== null) {
      this.performanceObserver.disconnect();
      this.performanceObserver = null;
    }
  }
}
