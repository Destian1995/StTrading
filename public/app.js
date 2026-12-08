import { candleChart } from './chart.js';
import { executionPrice, pointsFromPrice, priceFromPoints } from './contracts.js';

const $ = id => document.getElementById(id);
const chart = candleChart($('chart'), $('ohlc'), $('drawing-hint'), $('drawing-tools'), $('chart-volume-status'));
const icons = {
  brand: '<path d="M3 16.5l5-5 4 3.5 8-8M15 7h5v5M4 20h16" stroke-width="2.1"/>',
  terminal: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8m-4-3v3M7 13l3-3 3 2 4-4"/>',
  wallet: '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M21 10h-5a2.5 2.5 0 0 0 0 5h5m-5-2.5h.01M4 5l12-3"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  pie: '<path d="M10 3.3a9 9 0 1 0 10.7 10.7H10V3.3Z"/><path d="M14 3.3V10h6.7A9 9 0 0 0 14 3.3Z"/>',
  activity: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18Z"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 8a7 7 0 0 1 12-1l2 5M4 12l2 5a7 7 0 0 0 12-1"/>',
  ticket: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6m-6 4h6m-6 4h3"/>',
  up: '<path d="M12 19V5m-5 5 5-5 5 5"/>',
  down: '<path d="M12 5v14m-5-5 5 5 5-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  fit: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
  horizontal: '<path d="M3 12h18"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
  trend: '<path d="m5 17 14-10"/><circle cx="5" cy="17" r="2"/><circle cx="19" cy="7" r="2"/>',
  eraser: '<path d="M20 20H10l-6-6 10-10 6 6-10 10M8 10l6 6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  shield: '<path d="M12 22c5-2 8-5.8 8-11V5l-8-3-8 3v6c0 5.2 3 9 8 11Z"/><path d="m9 12 2 2 4-5"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5"/>',
  empty: '<path d="M4 8h16l1 11H3l1-11Zm4 0 2-4h4l2 4m-7 6h6"/>',
};

const svg = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
for (const node of document.querySelectorAll('[data-icon]')) node.innerHTML = svg(node.dataset.icon);

const state = {
  instruments: [], quotes: {}, candles: [], accounts: [], account: null, accountId: localStorage.getItem('sttrader-account'),
  symbol: 'EURUSD', period: '15m', group: 'all', side: 'buy', portfolioTab: 'positions', rate: null,
  chartLoading: true, chartCached: false, quoteLoading: true, submitting: false, watchKey: 0, chartKey: 0, rateKey: 0, accountKey: 0,
};
const types = { market: 'Рыночная', limit: 'Лимитная', stop: 'Стоп-заявка' };
const statuses = { closed: 'Закрыта', cancelled: 'Отменена', rejected: 'Отклонена' };
const openEmpty = {
  positions: ['Открытых позиций пока нет', 'Исполненные заявки появятся в этом разделе.'],
  orders: ['Нет активных заявок', 'Лимитные и стоп-заявки ожидают здесь исполнения.'],
  history: ['История пока пуста', 'Здесь будут закрытые позиции и завершённые заявки.'],
};
const dateTime = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Saratov', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 8 });
const display = instrument => instrument?.group === 'Forex' ? `${instrument.id.slice(0, 3)}/${instrument.id.slice(3)}` : instrument?.id ?? '—';
const selected = () => state.instruments.find(item => item.id === state.symbol);
const instrumentFor = id => state.instruments.find(item => item.id === id);
const price = (value, item = selected()) => value == null ? '—' : value.toFixed(item?.digits ?? 2);
const pct = value => value == null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
const time = value => value ? dateTime.format(value) : '—';
const tone = value => value > 0 ? 'gain' : value < 0 ? 'loss' : '';
const cash = (value, currency) => value == null || !currency || !Number.isFinite(value) ? '—' :
  `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(value)} ${currency}`;
function positionResult(position, currency) {
  const approximate = position.pnl == null && Number.isFinite(position.estimatedPnl);
  const value = position.pnl ?? position.estimatedPnl ?? position.pnlQuote;
  const unit = approximate || position.pnl != null ? currency : position.quoteCurrency;
  if (!Number.isFinite(value) || !unit) return { text: '—', color: '', detail: 'Расчёт пока недоступен.' };
  const decimals = value && Math.abs(value) < .01 ? Math.min(8, Math.ceil(-Math.log10(Math.abs(value)))) : 2;
  const formatted = new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: 2, maximumFractionDigits: decimals, signDisplay: 'exceptZero',
  }).format(value);
  const detail = approximate ? `Оценка по курсу на момент входа${position.entryRateDate ? ' · ' + position.entryRateDate : ''}` :
    position.pnl == null ? 'Результат в валюте инструмента' : 'Результат в валюте счёта';
  return { text: `${approximate ? '≈ ' : ''}${formatted} ${unit}`, color: tone(value), detail: `${detail} · Котировка: ${time(position.quoteTime)}` };
}
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const iconClass = item => item.group === 'Forex' ? 'forex' : item.group === 'Мосбиржа' ? 'ru' : '';
const directionText = side => side === 'buy' ? 'Покупка' : 'Продажа';

async function api(path, body) {
  const response = await fetch('/api/' + path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error ?? 'Данные временно недоступны.');
    error.status = response.status;
    throw error;
  }
  return result;
}

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4700);
}

function formError(id, message = '') {
  $(id).textContent = message;
  $(id).hidden = !message;
}

function choose(root, prop, value) {
  for (const button of $(root).querySelectorAll('button')) {
    const active = button.dataset[prop] === value;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active);
  }
}

function visibleInstruments() {
  const query = $('market-search').value.toLocaleLowerCase('ru').replace(/\//g, '').trim();
  return state.instruments.filter(item => {
    const groupMatches = Boolean(query) || state.group === 'all' || item.group === state.group;
    return groupMatches && `${item.id} ${item.name}`.toLocaleLowerCase('ru').includes(query);
  });
}

function renderMarkets() {
  const rows = visibleInstruments();
  const list = $('market-list');
  const focus = list.contains(document.activeElement) ? document.activeElement.dataset.symbol : null;
  if (!rows.length) {
    list.innerHTML = '<p class="placeholder">Инструменты не найдены.</p>';
    return;
  }
  list.innerHTML = rows.map(item => {
    const quote = state.quotes[item.id];
    const active = item.id === state.symbol;
    return `<button type="button" class="market-row ${active ? 'active' : ''}" aria-pressed="${active}" data-symbol="${item.id}">
      <span class="symbol-icon ${iconClass(item)}">${escape(item.icon)}</span>
      <span class="market-name"><strong>${display(item)}</strong><small>${escape(item.name)}</small></span>
      <span class="market-price"><span>${price(quote?.price, item)}</span><small class="${tone(quote?.change)}">${pct(quote?.change)}</small></span>
    </button>`;
  }).join('');
  if (focus) list.querySelector(`[data-symbol="${focus}"]`)?.focus({ preventScroll: true });
}

function renderChart(reset = false) {
  const item = selected();
  if (!item) return;
  const quote = state.quotes[item.id];
  $('current-icon').className = 'symbol-icon ' + iconClass(item);
  $('current-icon').textContent = item.icon;
  $('current-symbol').textContent = display(item);
  $('current-name').textContent = item.name;
  $('chart-price').textContent = price(quote?.price);
  $('chart-change').textContent = pct(quote?.change);
  $('chart-change').className = tone(quote?.change);
  const label = quote?.stale ? 'Последняя сохранённая цена' : quote?.executable ? (item.feed ? 'Котировка доступна' : 'Котировка с задержкой') :
    quote?.trading === false ? 'Рынок закрыт' : quote ? 'Котировка устарела' : state.quoteLoading ? 'Загрузка котировки' : 'Котировка недоступна';
  $('market-state').lastElementChild.textContent = label;
  $('market-state').classList.toggle('live', Boolean(quote?.executable));
  const source = item.feed ? 'Yahoo Finance' : 'Мосбиржа ISS';
  $('data-source').textContent = state.chartCached ? source + ' · сохранённые свечи' : source;
  $('quote-time').textContent = quote ? time(quote.time) : '—';
  $('chart-message').textContent = state.chartLoading ? 'Загрузка графика…' : 'Источник пока не вернул свечи для этого периода.';
  $('chart-message').hidden = state.candles.length > 0;
  const positions = state.account?.positions.filter(position => position.symbol === item.id) ?? [];
  const badges = $('chart-positions');
  badges.hidden = !positions.length;
  badges.innerHTML = positions.map(position => {
    const result = positionResult(position, state.account.currency);
    return `<div class="chart-position ${position.side === 'sell' ? 'short' : ''}" title="${escape(result.detail)}">
      <span>${directionText(position.side)} · ${number.format(position.quantity)}</span>
      <span class="chart-position-price">Вход ${price(position.entry, item)}</span>
      <strong class="${result.color}">${escape(result.text)}</strong>
    </div>`;
  }).join('');
  chart.set(state.candles, quote, item.digits, state.period, item.id, reset, positions);
}

async function fetchQuotes() {
  if (!selected()) return;
  const key = ++state.watchKey;
  const wanted = [...new Set([state.symbol, ...visibleInstruments().map(item => item.id)])];
  const moex = wanted.filter(id => !instrumentFor(id).feed);
  const sets = [wanted.filter(id => instrumentFor(id).feed), moex].filter(group => group.length);
  await Promise.all(sets.map(async group => {
    let pairs;
    try { pairs = await api('quotes?symbols=' + group.join(',')); }
    catch { pairs = group.map(id => [id, state.quotes[id] ? { ...state.quotes[id], executable: false, stale: true } : null]); }
    if (key !== state.watchKey) return;
    for (const [id, quote] of pairs) state.quotes[id] = quote;
    if (group.includes(state.symbol)) state.quoteLoading = false;
    renderMarkets();
    renderChart();
    renderTicket();
  }));
}

async function fetchChart(reset = false) {
  if (!selected()) return;
  if (reset) {
    state.candles = [];
    state.chartLoading = true;
    state.chartCached = false;
    renderChart(true);
  }
  const key = ++state.chartKey;
  try {
    const result = await api(`chart?symbol=${state.symbol}&period=${state.period}`);
    if (key !== state.chartKey) return;
    if (result.candles.length || !state.candles.length) state.candles = result.candles;
    state.chartCached = result.cached || (!result.candles.length && Boolean(state.candles.length));
  } catch {
    if (key !== state.chartKey) return;
    state.chartCached = Boolean(state.candles.length);
  }
  state.chartLoading = false;
  renderChart();
}

async function fetchRate() {
  const item = selected();
  const account = state.accounts.find(row => row.id === state.accountId);
  const key = ++state.rateKey;
  if (!item || !account) return;
  if (state.rate?.from !== item.currency || state.rate?.to !== account.currency) state.rate = null;
  if (item.currency === account.currency) {
    state.rate = { from: item.currency, to: account.currency, rate: 1 };
    renderTicket();
    return;
  }
  renderTicket();
  const rate = await api(`rate?from=${item.currency}&to=${account.currency}`).catch(() => null);
  if (key !== state.rateKey) return;
  state.rate = rate && { ...rate, from: item.currency, to: account.currency };
  renderTicket();
}

function renderTicket() {
  const item = selected();
  const account = state.accounts.find(row => row.id === state.accountId);
  const quote = state.quotes[state.symbol];
  const type = $('order-type').value;
  const market = type === 'market';
  const contract = item?.contract?.accountCurrency === account?.currency ? item?.contract : null;
  const trigger = $('trigger');
  trigger.required = !market;
  $('trigger-field').hidden = market;
  const mid = quote?.price;
  const dealing = Number.isFinite(mid) ? executionPrice({ side: state.side, contract }, mid) : null;
  const amount = market ? dealing : trigger.valueAsNumber;
  const marginPrice = market && contract ? mid : amount;
  const cost = Number.isFinite(marginPrice) && marginPrice > 0
    ? marginPrice * $('quantity').valueAsNumber * (state.rate?.rate ?? NaN) / (contract?.leverage ?? 1) : null;
  $('ticket-price-label').textContent = market ? contract ? state.side === 'buy' ? 'Покупка (Ask)' : 'Продажа (Bid)' : 'Последняя цена' : 'Цена срабатывания';
  $('ticket-price').textContent = Number.isFinite(amount) ? price(amount) : '—';
  $('ticket-margin').textContent = cash(cost, account?.currency);
  $('rate-row').hidden = !account || item?.currency === account.currency;
  $('ticket-rate').textContent = state.rate?.date ? number.format(state.rate.rate) : '—';
  $('ticket-rate').title = state.rate?.date ? `Frankfurter · ${state.rate.date}` : 'Справочный курс недоступен';
  $('ticket-contract').hidden = !contract;
  if (contract) {
    $('ticket-contract-name').textContent = `${contract.name} · ${contract.date.split('-').reverse().join('.')}`;
    const rows = [
      ['Плечо', `1:${contract.leverage}`],
      ['Залог за лот', `${number.format(contract.contractUnits / contract.leverage)} ${contract.currency}`],
      ['Спред', `${number.format(contract.spreadPips)} пипса`],
      ['Шаг цены', price(contract.tickSize)],
      ['Комиссия', 'Нет'],
      ['ФП покупки / продажи¹', `${number.format(contract.longAdjustment)} / ${number.format(contract.shortAdjustment)}`],
    ];
    $('ticket-contract-values').innerHTML = rows.map(([key, value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`).join('');
  }
  if (item) {
    $('ticket-point-size').textContent = `1 пункт = ${price(10 ** -item.digits, item)} ${item.currency}. Отсчёт от цены входа.`;
    showLevelPrices('stop-loss', 'take-profit', amount, state.side, item);
  }
  const button = $('send-order');
  button.className = 'submit ' + state.side;
  button.textContent = market ? `${state.side === 'buy' ? 'Купить' : 'Продать'} ${display(item)}` : 'Разместить заявку';
  button.disabled = state.submitting || !account || !state.rate || !quote || quote.stale || (market && !quote.executable);
  button.title = button.disabled && !state.submitting ? 'Для заявки нужны котировка и курс пересчёта' : '';
}

function renderMetrics() {
  const item = state.account;
  const currency = item?.currency;
  $('balance').textContent = cash(item?.balance, currency);
  const estimate = item?.estimatedTotalPnl;
  $('equity').textContent = estimate == null ? cash(item?.equity, currency) : '≈ ' + cash(item.balance + estimate, currency);
  $('available').textContent = cash(item?.available, currency);
  $('pnl').textContent = estimate == null ? cash(item?.totalPnl, currency) : '≈ ' + cash(estimate, currency);
  $('pnl').className = tone(item?.totalPnl ?? estimate);
  for (const id of ['equity', 'pnl']) $(id).title = estimate == null ? '' : 'Оценка: для части позиций использован курс на момент входа.';
}

function showLevelPrices(stopId, targetId, entry, side, instrument) {
  for (const [id, level] of [[stopId, 'stopLoss'], [targetId, 'takeProfit']]) {
    const points = $(id).valueAsNumber;
    const preview = $(id + '-preview');
    const estimate = Number.isSafeInteger(points) && Number.isFinite(entry) && entry > 0
      ? priceFromPoints(entry, points, instrument.digits, side, level) : null;
    preview.hidden = estimate === null;
    preview.textContent = estimate === null ? '' : `Цена ${price(estimate, instrument)}`;
  }
}

function renderAccounts() {
  const select = $('account-select');
  select.replaceChildren(...state.accounts.map(item => new Option(`${item.name} · ${item.currency}`, item.id)));
  select.value = state.accountId ?? '';
  $('accounts-grid').innerHTML = state.accounts.map(item => `<article class="panel account-card ${item.id === state.accountId ? 'selected' : ''}">
    <div class="account-card-header"><span class="account-card-icon">${svg('wallet')}</span><div><h2>${escape(item.name)}</h2><small>${item.currency} · Демо-счёт</small></div></div>
    <div><span class="metric-label">Баланс</span><strong>${cash(item.balance, item.currency)}</strong></div>
    <span class="muted">Начальный депозит · ${cash(item.deposit, item.currency)}</span>
    <button class="secondary" type="button" data-account="${item.id}">${item.id === state.accountId ? 'Открыть терминал' : 'Выбрать счёт'}</button>
  </article>`).join('');
}

function cell(value, classes = '') { return `<td class="${classes}">${escape(value)}</td>`; }

function renderPortfolio() {
  const item = state.account;
  const tab = state.portfolioTab;
  const rows = item?.[tab] ?? [];
  $('positions-count').textContent = item?.positions.length ?? 0;
  $('orders-count').textContent = item?.orders.length ?? 0;
  $('export').hidden = tab !== 'history' || rows.length === 0;
  if (!rows.length) {
    const [title, description] = openEmpty[tab];
    $('portfolio-body').innerHTML = `<div class="empty"><span class="empty-icon">${svg('empty')}</span><strong>${title}</strong><p>${description}</p></div>`;
    return;
  }
  const columns = {
    positions: ['Инструмент', 'Сторона', 'Объём', 'Цена входа', 'Текущая цена', 'Стоп-лосс', 'Тейк-профит', 'Залог', 'P/L', 'Действие'],
    orders: ['Инструмент', 'Сторона', 'Тип', 'Объём', 'Цена заявки', 'Стоп-лосс', 'Тейк-профит', 'Создана', 'Действие'],
    history: ['Время', 'Инструмент', 'Сторона', 'Объём', 'Вход', 'Выход', 'Статус', 'Результат', 'Комментарий'],
  }[tab];
  const content = rows.map(row => {
    const instrument = instrumentFor(row.symbol);
    const symbol = cell(display(instrument));
    const side = cell(directionText(row.side), row.side === 'buy' ? 'gain' : 'loss');
    const quantity = cell(number.format(row.quantity), 'number');
    const entry = cell(price(row.entry, instrument), 'number');
    const breakpoints = cell(price(row.stopLoss, instrument), 'number') + cell(price(row.takeProfit, instrument), 'number');
    const result = positionResult(row, item.currency);
    const pnl = tab === 'positions'
      ? `<td class="number ${result.color}" title="${escape(result.detail)}">${escape(result.text)}</td>`
      : cell(cash(row.pnl, item.currency), 'number ' + tone(row.pnl));
    const action = (name, label) => `<button type="button" class="secondary" data-operation="${name}" data-id="${row.id}">${label}</button>`;
    if (tab === 'positions') {
      const positionSymbol = row.contract ? `<td>${display(instrument)}<small class="position-contract" title="${escape(row.contract.name)}">БКС · 1:${row.contract.leverage}</small></td>` : symbol;
      const actions = `<td class="position-actions">${action('edit', 'Изменить')}${action('close', 'Закрыть')}</td>`;
      return `<tr>${positionSymbol + side + quantity + entry + cell(price(row.price, instrument), 'number') + breakpoints + cell(cash(row.margin, item.currency), 'number') + pnl + actions}</tr>`;
    }
    if (tab === 'orders') return `<tr>${symbol + side + cell(types[row.type]) + quantity + cell(price(row.trigger, instrument), 'number') + breakpoints + cell(time(row.created))}<td>${action('cancel', 'Отменить')}</td></tr>`;
    return `<tr>${cell(time(row.resolved)) + symbol + side + quantity + entry + cell(price(row.exit, instrument), 'number') + cell(statuses[row.status]) + pnl + cell(row.reason)}</tr>`;
  }).join('');
  $('portfolio-body').innerHTML = `<div class="table-wrap"><table><thead><tr>${columns.map(name => `<th scope="col">${name}</th>`).join('')}</tr></thead><tbody>${content}</tbody></table></div>`;
}

async function fetchAccount() {
  if (!state.accountId) return;
  const key = ++state.accountKey;
  const account = await api(`accounts/${state.accountId}`);
  if (key !== state.accountKey) return;
  state.account = account;
  const summary = state.accounts.find(row => row.id === account.id);
  if (summary) summary.balance = account.balance;
  renderMetrics();
  renderPortfolio();
  renderChart();
  if ($('accounts-view').classList.contains('active')) renderAccounts();
}

function activateAccount(id) {
  state.accountId = id;
  state.account = null;
  localStorage.setItem('sttrader-account', id);
  renderAccounts();
  renderMetrics();
  renderPortfolio();
  renderChart();
  formError('trade-error');
  fetchAccount().catch(error => toast(error.message));
  fetchRate();
}

function view(name) {
  for (const key of ['terminal', 'accounts']) {
    const active = key === name;
    $(key + '-view').classList.toggle('active', active);
    $('nav-' + key).classList.toggle('active', active);
    if (active) $('nav-' + key).setAttribute('aria-current', 'page');
    else $('nav-' + key).removeAttribute('aria-current');
  }
  if (name === 'accounts') renderAccounts();
}

function selectSymbol(id) {
  if (state.symbol === id) return;
  state.symbol = id;
  state.quoteLoading = !state.quotes[id];
  const item = selected();
  $('quantity').value = item.group === 'Forex' ? '1000' : '1';
  $('quantity').min = item.group === 'Forex' ? '0.000001' : '1';
  $('quantity').step = item.group === 'Forex' ? 'any' : '1';
  $('quantity-unit').textContent = item.group === 'Forex' ? 'ед. базовой валюты' : 'акции';
  for (const field of ['trigger', 'stop-loss', 'take-profit']) $(field).value = '';
  formError('trade-error');
  renderMarkets();
  fetchChart(true);
  fetchQuotes();
  fetchRate();
}

$('nav-terminal').addEventListener('click', () => view('terminal'));
$('nav-accounts').addEventListener('click', () => view('accounts'));
$('account-select').addEventListener('change', event => activateAccount(event.target.value));
$('accounts-grid').addEventListener('click', event => {
  const id = event.target.closest('[data-account]')?.dataset.account;
  if (!id) return;
  if (id !== state.accountId) activateAccount(id);
  view('terminal');
});

for (const button of document.querySelectorAll('.new-account')) button.addEventListener('click', () => {
  $('account-form').reset();
  formError('account-error');
  $('new-account-dialog').showModal();
  $('account-name').focus();
});
$('dialog-close').addEventListener('click', () => $('new-account-dialog').close());
$('account-form').addEventListener('submit', async event => {
  event.preventDefault();
  formError('account-error');
  $('create-account').disabled = true;
  try {
    const account = await api('accounts', {
      name: $('account-name').value, deposit: $('account-deposit').valueAsNumber, currency: $('account-currency').value,
    });
    state.accounts.push(account);
    $('new-account-dialog').close();
    activateAccount(account.id);
    view('terminal');
    toast('Демо-счёт создан.');
  } catch (error) {
    formError('account-error', error.message);
  } finally {
    $('create-account').disabled = false;
  }
});

$('market-tabs').addEventListener('click', event => {
  const group = event.target.closest('[data-group]')?.dataset.group;
  if (!group || state.group === group) return;
  state.group = group;
  $('market-search').value = '';
  choose('market-tabs', 'group', group);
  $('market-list').scrollTop = 0;
  renderMarkets();
  fetchQuotes();
});
let searchTimer;
$('market-search').addEventListener('input', () => {
  $('market-list').scrollTop = 0;
  renderMarkets();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(fetchQuotes, 260);
});
$('market-list').addEventListener('click', event => {
  const symbol = event.target.closest('[data-symbol]')?.dataset.symbol;
  if (symbol) selectSymbol(symbol);
});
$('periods').addEventListener('click', event => {
  const period = event.target.closest('[data-period]')?.dataset.period;
  if (!period || state.period === period) return;
  state.period = period;
  choose('periods', 'period', period);
  fetchChart(true);
});
$('zoom-in').addEventListener('click', () => chart.zoom(-1));
$('zoom-out').addEventListener('click', () => chart.zoom(1));
$('zoom-reset').addEventListener('click', chart.reset);
$('drawing-tools').addEventListener('click', event => {
  const tool = event.target.closest('[data-tool]')?.dataset.tool;
  if (tool) chart.toggleTool(tool);
});
const indicatorMenu = $('indicator-menu');
for (const input of indicatorMenu.querySelectorAll('[data-indicator]')) input.checked = chart.hasIndicator(input.dataset.indicator);
indicatorMenu.addEventListener('change', event => {
  const input = event.target;
  if (input.dataset.indicator) chart.setIndicator(input.dataset.indicator, input.checked);
});
document.addEventListener('click', event => {
  if (!indicatorMenu.contains(event.target)) indicatorMenu.open = false;
});
indicatorMenu.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    indicatorMenu.open = false;
    indicatorMenu.querySelector('summary').focus();
  }
});
$('refresh').addEventListener('click', async () => {
  $('refresh').disabled = true;
  await Promise.all([fetchQuotes(), fetchChart(), fetchRate(), fetchAccount().catch(error => toast(error.message))]);
  $('refresh').disabled = false;
});

$('direction').addEventListener('click', event => {
  const side = event.target.closest('[data-side]')?.dataset.side;
  if (!side) return;
  state.side = side;
  choose('direction', 'side', side);
  formError('trade-error');
  renderTicket();
});
$('trade-form').addEventListener('input', () => { formError('trade-error'); renderTicket(); });
let retryOrder;
$('trade-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (state.submitting) return;
  const id = state.accountId;
  const type = $('order-type').value;
  const data = {
    symbol: state.symbol, side: state.side, type, quantity: $('quantity').valueAsNumber,
    trigger: $('trigger').valueAsNumber || null,
    stopLossPoints: $('stop-loss').valueAsNumber || null,
    takeProfitPoints: $('take-profit').valueAsNumber || null,
  };
  const fingerprint = JSON.stringify([id, data]);
  if (retryOrder?.fingerprint !== fingerprint) retryOrder = { fingerprint, id: crypto.randomUUID() };
  state.submitting = true;
  formError('trade-error');
  renderTicket();
  try {
    await api(`accounts/${id}/orders`, { ...data, requestId: retryOrder.id });
    retryOrder = null;
    toast(type === 'market' ? 'Демо-позиция открыта.' : 'Заявка размещена.');
    if (id === state.accountId) {
      state.portfolioTab = type === 'market' ? 'positions' : 'orders';
      choose('portfolio-tabs', 'tab', state.portfolioTab);
      fetchAccount().catch(error => toast(error.message));
    }
  } catch (error) {
    if (error.status && error.status < 500) retryOrder = null;
    formError('trade-error', error.message);
  } finally {
    state.submitting = false;
    renderTicket();
  }
});

$('portfolio-tabs').addEventListener('click', event => {
  const tab = event.target.closest('[data-tab]')?.dataset.tab;
  if (!tab) return;
  state.portfolioTab = tab;
  choose('portfolio-tabs', 'tab', tab);
  renderPortfolio();
});
const pendingActions = new Set();
const editDialog = $('edit-position-dialog');
let editingPosition;

function showPositionEditor(id) {
  const position = state.account?.positions.find(row => row.id === id);
  if (!position) {
    toast('Позиция уже закрыта или отсутствует.');
    return;
  }
  const instrument = instrumentFor(position.symbol);
  editingPosition = { accountId: state.accountId, id, revision: position.protectionRevision ?? 0, position, instrument };
  $('edit-position-summary').textContent = `${display(instrument)} · ${directionText(position.side)} · Объём ${number.format(position.quantity)}`;
  $('edit-position-entry').textContent = price(position.entry, instrument);
  $('edit-position-price').textContent = price(position.price, instrument);
  $('edit-stop-loss').value = position.stopLoss == null ? '' : pointsFromPrice(position.entry, position.stopLoss, instrument.digits, position.side, 'stopLoss');
  $('edit-take-profit').value = position.takeProfit == null ? '' : pointsFromPrice(position.entry, position.takeProfit, instrument.digits, position.side, 'takeProfit');
  $('edit-point-size').textContent = `1 пункт = ${price(10 ** -instrument.digits, instrument)} ${instrument.currency}. Отсчёт от цены входа.`;
  showLevelPrices('edit-stop-loss', 'edit-take-profit', position.entry, position.side, instrument);
  formError('edit-position-error');
  editDialog.showModal();
  $('edit-stop-loss').focus();
}

$('edit-position-close').addEventListener('click', () => editDialog.close());
$('edit-position-cancel').addEventListener('click', () => editDialog.close());
editDialog.addEventListener('cancel', event => {
  if ($('edit-position-save').disabled) event.preventDefault();
});
$('edit-position-form').addEventListener('input', () => {
  formError('edit-position-error');
  const { position, instrument } = editingPosition;
  showLevelPrices('edit-stop-loss', 'edit-take-profit', position.entry, position.side, instrument);
});
$('edit-position-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!editingPosition || $('edit-position-save').disabled) return;
  const { accountId, id, revision } = editingPosition;
  const value = input => $(input).value === '' ? null : $(input).valueAsNumber;
  const buttons = ['edit-position-close', 'edit-position-cancel', 'edit-position-save'];
  for (const button of buttons) $(button).disabled = true;
  formError('edit-position-error');
  try {
    await api(`accounts/${accountId}/position-levels`, {
      id, revision, stopLossPoints: value('edit-stop-loss'), takeProfitPoints: value('edit-take-profit'),
    });
    editDialog.close();
    toast('Уровни позиции сохранены.');
    if (accountId === state.accountId) fetchAccount().catch(error => toast(error.message));
  } catch (error) {
    formError('edit-position-error', error.message);
    if (accountId === state.accountId) fetchAccount().catch(() => {});
  } finally {
    for (const button of buttons) $(button).disabled = false;
  }
});

$('portfolio-body').addEventListener('click', async event => {
  const button = event.target.closest('[data-operation]');
  if (!button || pendingActions.has(button.dataset.id)) return;
  const { operation, id } = button.dataset;
  if (operation === 'edit') {
    showPositionEditor(id);
    return;
  }
  const account = state.accountId;
  pendingActions.add(id);
  button.disabled = true;
  try {
    await api(`accounts/${account}/${operation}`, { id });
    toast(operation === 'close' ? 'Позиция закрыта.' : 'Заявка отменена.');
    if (account === state.accountId) await fetchAccount();
  } catch (error) {
    toast(error.message);
  } finally {
    pendingActions.delete(id);
    button.disabled = false;
  }
});

$('export').addEventListener('click', () => {
  const headers = ['Время UTC', 'Инструмент', 'Сторона', 'Тип', 'Объём', 'Цена заявки', 'Вход', 'Выход', 'Статус', 'P/L', 'Валюта', 'Комментарий'];
  const rows = state.account.history.map(row => [
    new Date(row.resolved).toISOString(), row.symbol, directionText(row.side), types[row.type], row.quantity,
    row.trigger, row.entry, row.exit, statuses[row.status], row.pnl, state.account.currency, row.reason,
  ]);
  const csv = [headers, ...rows].map(row => row.map(value => '"' + String(value ?? '').replaceAll('"', '""') + '"').join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'ordivelto-history.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

async function init() {
  const names = new Intl.DisplayNames(['ru'], { type: 'currency' });
  $('currencies').replaceChildren(...Intl.supportedValuesOf('currency').map(code => {
    const option = document.createElement('option');
    option.value = code;
    option.label = names.of(code);
    return option;
  }));
  renderPortfolio();
  try {
    const [instruments, accounts] = await Promise.all([api('instruments'), api('accounts')]);
    state.instruments = instruments;
    state.accounts = accounts;
    const id = accounts.some(item => item.id === state.accountId) ? state.accountId : accounts[0].id;
    activateAccount(id);
    renderMarkets();
    fetchChart(true);
    fetchQuotes();
  } catch (error) {
    toast('Загрузка терминала прервана. ' + error.message);
    return;
  }
  setInterval(() => {
    fetchQuotes();
    fetchChart();
    fetchRate();
    fetchAccount().catch(error => toast(error.message));
  }, 30_000);
}

init();
