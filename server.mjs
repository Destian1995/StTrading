import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { byId, getChart, getQuote, getRate, instruments, periods } from './market.mjs';
import { ledger, TradeError } from './ledger.mjs';

const base = fileURLToPath(new URL('.', import.meta.url));
const store = ledger(resolve(base, process.env.STTRADER_DATA_FILE || '.data/accounts.json'));
const port = Number(process.env.PORT ?? 4173);
const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/chart.js': ['chart.js', 'text/javascript; charset=utf-8'],
  '/contracts.js': ['contracts.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

function send(response, data, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function body(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw new TradeError('Ожидается запрос JSON.');
  const origin = request.headers.origin;
  if (origin && new URL(origin).host !== request.headers.host) throw new TradeError('Недопустимый источник запроса.');
  let content = '';
  request.setEncoding('utf8');
  for await (const chunk of request) {
    content += chunk;
    if (content.length > 8192) throw new TradeError('Запрос превышает допустимый размер.');
  }
  try {
    const result = JSON.parse(content);
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
    return result;
  } catch {
    throw new TradeError('Некорректный запрос JSON.');
  }
}

async function route(request, response) {
  const { pathname, searchParams } = new URL(request.url, 'http://localhost');
  if (request.method === 'GET') {
    if (Object.hasOwn(files, pathname)) {
      const [file, type] = files[pathname];
      const data = await readFile(resolve(base, 'public', file));
      response.writeHead(200, {
        'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache',
        'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'",
      });
      return response.end(data);
    }
    if (pathname === '/api/instruments') return send(response, instruments);
    if (pathname === '/api/accounts') return send(response, store.list());
    if (pathname === '/api/quotes') {
      const symbols = [...new Set((searchParams.get('symbols') ?? '').split(','))].filter(id => Object.hasOwn(byId, id));
      return send(response, await Promise.all(symbols.map(async id => [id, await getQuote(id)])));
    }
    if (pathname === '/api/chart') {
      const id = searchParams.get('symbol');
      const period = searchParams.get('period');
      if (!Object.hasOwn(byId, id) || !Object.hasOwn(periods, period)) throw new TradeError('Инструмент или период не поддерживается.');
      return send(response, await getChart(id, period));
    }
    if (pathname === '/api/rate') {
      const from = searchParams.get('from') ?? '';
      const to = searchParams.get('to') ?? '';
      if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) throw new TradeError('Неверный код валюты.');
      return send(response, await getRate(from, to));
    }
    const details = /^\/api\/accounts\/([\w-]+)$/.exec(pathname);
    if (details) return send(response, await store.details(details[1]));
  }
  if (request.method === 'POST') {
    if (pathname === '/api/accounts') return send(response, store.create(await body(request)), 201);
    const action = /^\/api\/accounts\/([\w-]+)\/(orders|close|cancel|position-levels)$/.exec(pathname);
    if (action) {
      const [, id, operation] = action;
      const data = await body(request);
      if (operation === 'orders') return send(response, await store.submit(id, data), 201);
      if (operation === 'close') await store.close(id, data.id);
      else if (operation === 'position-levels') await store.editPosition(id, data);
      else store.cancel(id, data.id);
      return send(response, { ok: true });
    }
  }
  return send(response, { error: 'Страница не найдена.' }, 404);
}

const server = createServer((request, response) => {
  route(request, response).catch(error => {
    if (error instanceof TradeError) return send(response, { error: error.message }, 400);
    console.error(error);
    return send(response, { error: 'Терминал временно не может выполнить запрос.' }, 500);
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Ordivelto — http://127.0.0.1:${server.address().port}`);
});

function monitor() {
  store.tick().catch(error => console.error('Проверка заявок:', error.message));
}

setInterval(monitor, 30_000).unref();
monitor();
