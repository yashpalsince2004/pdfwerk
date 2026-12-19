import { startWorker } from '../src/lib/ocr.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createCanvas } from '@napi-rs/canvas';

// Exercise the production browser bundles in an isolated worker simulation.
// Reject external URLs and resolve every request directly from the built site.
test(
  'Self-hosted OCR recognizes real pixels with both models and no CDN',
  { timeout: 30000 },
  async () => {
    const base = 'https://pdfwerk.de/ocr/';
    const requests = [];
    function read(url) {
      const path = new URL(url, base);
      assert.equal(path.origin, 'https://pdfwerk.de');
      assert.match(path.pathname, /^\/ocr\/[a-z0-9.-]+$/i);
      requests.push(path.pathname);
      return readFileSync('dist' + path.pathname);
    }
    const common = {
      console,
      URL,
      Blob,
      File,
      WebAssembly,
      Uint8Array,
      ArrayBuffer,
      TextDecoder,
      TextEncoder,
      setTimeout,
      clearTimeout,
      atob,
      btoa,
      performance,
      Response,
      crypto,
      fetch: async (url) =>
        new Response(read(url), {
          headers: {
            'Content-Type': String(url).endsWith('.wasm')
              ? 'application/wasm'
              : 'application/octet-stream',
          },
        }),
    };
    class Worker {
      constructor(url) {
        const ctx = vm.createContext({
          ...common,
          location: new URL(url),
          WorkerGlobalScope: class {},
          navigator: { hardwareConcurrency: 2 },
          importScripts: (...urls) =>
            urls.forEach((u) => vm.runInContext(read(u).toString(), ctx, { filename: u })),
          addEventListener: (name, fn) => {
            if (name === 'message') this.handle = fn;
          },
          postMessage: (data) => queueMicrotask(() => this.onmessage({ data })),
        });
        ctx.self = ctx;
        ctx.importScripts(url);
      }
      postMessage(data) {
        queueMicrotask(() => this.handle({ data }));
      }
      terminate() {}
    }
    const host = vm.createContext({
      ...common,
      Worker,
      location: new URL(base),
      document: { baseURI: base },
    });
    host.window = host.self = host;
    globalThis.window = host;
    globalThis.document = {
      createElement: () => ({}),
      head: {
        append(script) {
          vm.runInContext(read(script.src).toString(), host);
          script.onload();
        },
      },
    };
    const canvas = createCanvas(1000, 240);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 1000, 240);
    ctx.font = '70px Arial';
    ctx.fillStyle = 'black';
    ctx.fillText('Dokument Test 123', 55, 130);
    const worker = await startWorker('deu+eng');
    try {
      const { data } = await worker.recognize(canvas.toBuffer('image/png'), {}, { tsv: true });
      assert.match(data.tsv, /Dokument/);
      assert.match(data.tsv, /123/);
      for (const language of ['deu', 'eng'])
        assert.ok(requests.includes('/ocr/' + language + '.traineddata.gz'));
      assert.ok(requests.some((p) => p.endsWith('.wasm')));
    } finally {
      await worker.terminate();
      delete globalThis.window;
      delete globalThis.document;
    }
  },
);
