import { eurusdStandardRub } from './public/contracts.js';

export const instruments = [
  { id: 'EURUSD', name: 'Евро / Доллар США', icon: '🇪🇺', feed: 'EURUSD=X', currency: 'USD', digits: 5, group: 'Forex', contract: eurusdStandardRub },
  { id: 'GBPUSD', name: 'Фунт / Доллар США', icon: '🇬🇧', feed: 'GBPUSD=X', currency: 'USD', digits: 5, group: 'Forex' },
  { id: 'USDJPY', name: 'Доллар США / Иена', icon: '🇯🇵', feed: 'USDJPY=X', currency: 'JPY', digits: 3, group: 'Forex' },
  { id: 'AUDUSD', name: 'Австралийский доллар / Доллар США', icon: '🇦🇺', feed: 'AUDUSD=X', currency: 'USD', digits: 5, group: 'Forex' },
  { id: 'USDCAD', name: 'Доллар США / Канадский доллар', icon: '🇨🇦', feed: 'USDCAD=X', currency: 'CAD', digits: 5, group: 'Forex' },
  { id: 'USDCHF', name: 'Доллар США / Франк', icon: '🇨🇭', feed: 'USDCHF=X', currency: 'CHF', digits: 5, group: 'Forex' },
  { id: 'AAPL', name: 'Apple', icon: 'A', feed: 'AAPL', currency: 'USD', digits: 2, group: 'Акции США' },
  { id: 'NVDA', name: 'NVIDIA', icon: 'N', feed: 'NVDA', currency: 'USD', digits: 2, group: 'Акции США' },
  { id: 'TSLA', name: 'Tesla', icon: 'T', feed: 'TSLA', currency: 'USD', digits: 2, group: 'Акции США' },
  { id: 'MSFT', name: 'Microsoft', icon: 'M', feed: 'MSFT', currency: 'USD', digits: 2, group: 'Акции США' },
  { id: 'SBER', name: 'Сбербанк', icon: 'С', currency: 'RUB', digits: 2, group: 'Мосбиржа' },
  { id: 'GAZP', name: 'Газпром', icon: 'Г', currency: 'RUB', digits: 2, group: 'Мосбиржа' },
  { id: 'LKOH', name: 'ЛУКОЙЛ', icon: 'Л', currency: 'RUB', digits: 2, group: 'Мосбиржа' },
];

export const byId = Object.fromEntries(instruments.map(item => [item.id, item]));
export const periods = {
  '5m': ['5m', '1d', 1, 5, 5],
  '15m': ['15m', '5d', 1, 15, 5],
  '1h': ['60m', '1mo', 60, 60, 16],
  '1d': ['1d', '6mo', 24, 1440, 170],
};

const cache = new Map();
const pending = new Map();
const MOEX = 'https://iss.moex.com/iss/engines/stock/markets/shares/boards/TQBR/securities';

async function json(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(4800),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function cached(key, ttl, load) {
  const existing = cache.get(key);
  if (existing && Date.now() - existing.updated < ttl) return existing.value;
  if (!pending.has(key)) {
    pending.set(key, Promise.resolve().then(load).then(value => {
      cache.set(key, { value, updated: Date.now() });
      return value;
    }).finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

const positive = value => Number.isFinite(value) && value > 0;
const tradingDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });
const rows = block => (block?.data ?? []).map(row => Object.fromEntries(block.columns.map((column, i) => [column, row[i]])));

async function yahoo(item, period) {
  const [interval, range] = periods[period];
  const path = `/v8/finance/chart/${encodeURIComponent(item.feed)}?interval=${interval}&range=${range}`;
  let data;
  try {
    data = await json('https://query1.finance.yahoo.com' + path);
  } catch {
    data = await json('https://query2.finance.yahoo.com' + path);
  }
  const result = data.chart?.result?.[0];
  const meta = result?.meta;
  const series = result?.indicators?.quote?.[0];
  if (!positive(meta?.regularMarketPrice) || !positive(meta?.regularMarketTime) || !series) throw new Error('Empty Yahoo Finance series');
  const candles = (result.timestamp ?? []).map((time, i) => ({
    time: time * 1000, open: series.open[i], high: series.high[i], low: series.low[i],
    close: series.close[i], volume: series.volume?.[i] ?? 0,
  })).filter(candle => [candle.open, candle.high, candle.low, candle.close].every(positive));
  const session = meta.currentTradingPeriod?.regular;
  const trading = session ? Date.now() / 1000 >= session.start && Date.now() / 1000 < session.end : null;
  return { candles, quote: quote(item, meta.regularMarketPrice, meta.regularMarketTime * 1000, meta.chartPreviousClose, 'Yahoo Finance', trading) };
}

function quote(item, price, time, previous, source, trading) {
  return { id: item.id, price, time, change: positive(previous) ? (price / previous - 1) * 100 : null, source, trading };
}

async function moexQuote(item) {
  const data = await json(`${MOEX}/${item.id}.json?iss.meta=off&iss.only=securities,marketdata`);
  const [security] = rows(data.securities);
  const [market] = rows(data.marketdata);
  const price = market?.LAST ?? market?.LCLOSEPRICE;
  const date = market?.TRADEDATE ?? market?.SYSTIME?.slice(0, 10) ?? tradingDate.format();
  const lastTrade = market?.TIME ?? market?.UPDATETIME;
  const time = Date.parse(`${date}T${lastTrade}+03:00`);
  if (!positive(price) || !positive(time)) throw new Error('Empty MOEX quote');
  const regularTrading = market.TRADINGSTATUS ? market.TRADINGSTATUS === 'T' : null;
  return quote(item, price, time, security?.PREVPRICE, 'Мосбиржа ISS', regularTrading);
}

async function moexCandles(item, period) {
  const [, , interval, minutes, days] = periods[period];
  const from = tradingDate.format(Date.now() - days * 86_400_000);
  const base = `${MOEX}/${item.id}/candles.json?iss.meta=off&interval=${interval}&from=${from}`;
  const gathered = [];
  for (let start = 0; start < 10_000;) {
    const data = await json(`${base}&start=${start}`);
    const page = rows(data.candles);
    gathered.push(...page);
    if (!page.length) break;
    start += page.length;
    const [cursor] = rows(data['candles.cursor']);
    if (cursor && start >= cursor.TOTAL) break;
  }
  const buckets = new Map();
  for (const row of gathered) {
    const time = Date.parse(row.begin.replace(' ', 'T') + '+03:00');
    if (!positive(time) || ![row.open, row.high, row.low, row.close].every(positive)) continue;
    const key = period === '1d' ? time : Math.floor(time / (minutes * 60_000)) * (minutes * 60_000);
    const candle = buckets.get(key);
    if (candle) {
      candle.high = Math.max(candle.high, row.high);
      candle.low = Math.min(candle.low, row.low);
      candle.close = row.close;
      candle.volume += row.volume ?? 0;
    } else {
      buckets.set(key, { time: key, open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume ?? 0 });
    }
  }
  return [...buckets.values()];
}

function yahooChart(item, period) {
  return cached(`chart:${item.id}:${period}`, 25_000, () => yahoo(item, period));
}

export async function getQuote(id) {
  const item = byId[id];
  const primaryKey = item.feed ? `chart:${id}:5m` : `quote:${id}`;
  try {
    const value = item.feed
      ? (await yahooChart(item, '5m')).quote
      : await cached(primaryKey, 25_000, () => moexQuote(item));
    const age = Date.now() - value.time;
    return { ...value, executable: value.trading !== false && age <= 45 * 60_000 && age >= -120_000 };
  } catch {
    const latest = cache.get(primaryKey)?.value;
    return latest ? { ...(latest.quote ?? latest), stale: true, executable: false } : null;
  }
}

export async function getChart(id, period) {
  const item = byId[id];
  const key = `chart:${id}:${period}`;
  try {
    const candles = item.feed
      ? (await yahooChart(item, period)).candles
      : await cached(key, 55_000, () => moexCandles(item, period));
    return { candles: candles.slice(-250), cached: false };
  } catch {
    const latest = cache.get(key)?.value;
    return { candles: (latest?.candles ?? latest ?? []).slice(-250), cached: Boolean(latest) };
  }
}

export async function getRate(from, to) {
  if (from === to) return { rate: 1, date: null };
  const key = `rate:${from}:${to}`;
  try {
    return await cached(key, 3_600_000, async () => {
      const { rate, date } = await json(`https://api.frankfurter.dev/v2/rate/${from}/${to}`);
      const age = Date.now() - Date.parse(date);
      if (!positive(rate) || !Number.isFinite(age) || age > 14 * 86_400_000) throw new Error('Missing conversion rate');
      return { rate, date };
    });
  } catch {
    return null;
  }
}
