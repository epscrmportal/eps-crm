// Local preview with the same security headers as Vercel. Run "npm start", then open
// http://localhost:4173/?demo for practice mode.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../public'), types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };
const headers = Object.fromEntries(JSON.parse(fs.readFileSync(path.resolve(root, '../vercel.json'))).headers[0].headers.map(h => [h.key, h.value]));
export const serve = (port, extra) => http.createServer((q, r) => {
  if (extra && q.url.startsWith('/api/')) return void q.pipe(http.request(extra + q.url, { method: q.method, headers: q.headers }, x => { r.writeHead(x.statusCode, x.headers); x.pipe(r); }));
  let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p === '/') p = '/index.html'; const f = path.join(root, p);
  if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('Not found'); }
  const h = { ...headers, 'content-type': types[f.split('.').pop()] || 'application/octet-stream' }; if (extra) h['Content-Security-Policy'] = h['Content-Security-Policy'].replace("connect-src 'self'", `connect-src 'self' ${extra}`);
  r.writeHead(200, h); fs.createReadStream(f).pipe(r);
}).listen(port, '127.0.0.1');
if (process.argv[1] === import.meta.filename) { serve(4173); console.log('http://localhost:4173/?demo'); }
