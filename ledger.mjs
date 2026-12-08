import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { byId, getQuote, getRate } from './market.mjs';
import { contractPrice, executionPrice, priceFromPoints } from './public/contracts.js';

export class TradeError extends Error {}

const requireValue = (condition, message) => {
  if (!condition) throw new TradeError(message);
};
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const currencyCodes = new Set(Intl.supportedValuesOf('currency'));
const direction = side => side === 'buy' ? 1 : -1;
const cashText = (amount, currency) => new Intl.NumberFormat('ru', { style: 'currency', currency }).format(amount);

function account(name, currency, deposit) {
  return { id: randomUUID(), name, currency, deposit, balance: deposit, created: Date.now(), positions: [], orders: [], history: [] };
}

function reserved(item) {
  return item.positions.reduce((total, position) => total + position.margin, 0);
}

function profit(position, price, rate) {
  return (price - position.entry) * position.quantity * rate * direction(position.side);
}

function levelPrice(values, type, entry, instrument, side) {
  const key = type + 'Points';
  if (!Object.hasOwn(values, key)) return values[type] ?? null;
  const points = values[key];
  if (points === null) return null;
  requireValue(Number.isSafeInteger(points), 'Укажите целое число пунктов.');
  const price = priceFromPoints(entry, points, instrument.digits, side, type);
  requireValue(price !== null, 'Измените расстояние в пунктах. Цена уровня должна быть положительной.');
  return price;
}

function open(item, order, quote, conversion) {
  const entry = executionPrice(order, quote.price);
  const mark = executionPrice(order, quote.price, true);
  const instrument = byId[order.symbol];
  const stopLoss = levelPrice(order, 'stopLoss', entry, instrument, order.side);
  const takeProfit = levelPrice(order, 'takeProfit', entry, instrument, order.side);
  const margin = order.quantity * quote.price * conversion.rate / (order.contract?.leverage ?? 1);
  requireValue(positive(margin), 'Стоимость сделки выходит за допустимые пределы.');
  requireValue(margin <= item.balance - reserved(item), `Недостаточно свободных средств. Требуется ${cashText(margin, item.currency)}.`);
  requireValue(!stopLoss || (stopLoss - mark) * direction(order.side) < 0, 'Стоп-лосс находится по неверную сторону цены закрытия.');
  requireValue(!takeProfit || (takeProfit - mark) * direction(order.side) > 0, 'Тейк-профит находится по неверную сторону цены закрытия.');
  item.positions.unshift({
    ...order, stopLoss, takeProfit, entry, entryQuoteTime: quote.time, opened: Date.now(), margin,
    entryRate: conversion.rate, entryRateDate: conversion.date,
  });
}

function close(item, position, quote, conversion, reason) {
  const exit = executionPrice(position, quote.price, true);
  const pnl = profit(position, exit, conversion.rate);
  requireValue(Number.isFinite(pnl) && Number.isFinite(item.balance + pnl), 'Результат сделки выходит за допустимые пределы.');
  item.balance += pnl;
  item.positions = item.positions.filter(row => row.id !== position.id);
  item.history.unshift({ ...position, status: 'closed', exit, exitQuoteTime: quote.time,
    resolved: Date.now(), pnl, exitRate: conversion.rate, exitRateDate: conversion.date, reason });
}

function cancel(item, order, status, reason) {
  item.orders = item.orders.filter(row => row.id !== order.id);
  item.history.unshift({ ...order, status, resolved: Date.now(), reason });
}

export function ledger(file) {
  let state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { accounts: [] };
  function commit(update) {
    const next = structuredClone(state);
    const result = update(next);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file + '.tmp', JSON.stringify(next, null, 2), 'utf8');
    renameSync(file + '.tmp', file);
    state = next;
    return result;
  }
  if (!state.accounts.length) commit(next => next.accounts.push(account('Основной счёт', 'USD', 10_000)));

  function get(id, from = state) {
    const found = from.accounts.find(item => item.id === id);
    requireValue(found, 'Демо-счёт не найден.');
    return found;
  }

  async function prices(rows, currency) {
    const symbols = [...new Set(rows.map(row => row.symbol))];
    return Object.fromEntries(await Promise.all(symbols.map(async id => {
      const [quote, conversion] = await Promise.all([getQuote(id), getRate(byId[id].currency, currency)]);
      return [id, { quote, conversion }];
    })));
  }

  let processing;
  function tick() {
    if (processing) return processing;
    processing = (async () => {
      const candidates = state.accounts.filter(item => item.orders.length || item.positions.some(position => position.stopLoss || position.takeProfit));
      const snapshots = await Promise.all(candidates.map(async item => {
        const rows = [...item.orders, ...item.positions.filter(position => position.stopLoss || position.takeProfit)];
        return { id: item.id, rows: new Set(rows.map(row => row.id)), data: await prices(rows, item.currency) };
      }));
      const actions = [];
      for (const snapshot of snapshots) {
        const item = get(snapshot.id);
        for (const position of item.positions.filter(row => snapshot.rows.has(row.id))) {
          const current = snapshot.data[position.symbol];
          if (!current?.quote?.executable || !current.conversion || current.quote.time <= position.entryQuoteTime) continue;
          const move = direction(position.side);
          const mark = executionPrice(position, current.quote.price, true);
          const hitStop = position.stopLoss && current.quote.time > (position.stopLossQuoteTime ?? position.entryQuoteTime) &&
            (mark - position.stopLoss) * move <= 0;
          const hitTarget = position.takeProfit && current.quote.time > (position.takeProfitQuoteTime ?? position.entryQuoteTime) &&
            (mark - position.takeProfit) * move >= 0;
          if (hitStop || hitTarget) actions.push(next => close(get(item.id, next), position, current.quote, current.conversion, hitStop ? 'Стоп-лосс' : 'Тейк-профит'));
        }
        for (const order of item.orders.filter(row => snapshot.rows.has(row.id))) {
          const current = snapshot.data[order.symbol];
          if (!current?.quote?.executable || !current.conversion || current.quote.time <= order.startQuoteTime) continue;
          const move = (executionPrice(order, current.quote.price) - order.trigger) * direction(order.side);
          if (order.type === 'limit' ? move > 0 : move < 0) continue;
          actions.push(next => {
            const target = get(item.id, next);
            try {
              open(target, order, current.quote, current.conversion);
              target.orders = target.orders.filter(row => row.id !== order.id);
            } catch (error) {
              if (!(error instanceof TradeError)) throw error;
              cancel(target, order, 'rejected', error.message);
            }
          });
        }
      }
      if (actions.length) commit(next => actions.forEach(action => action(next)));
    })().finally(() => { processing = null; });
    return processing;
  }

  return {
    tick,
    list() {
      return state.accounts.map(({ id, name, currency, deposit, balance }) => ({ id, name, currency, deposit, balance }));
    },
    create(body) {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const currency = typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : '';
      requireValue(name.length > 0 && name.length <= 60, 'Введите название счёта до 60 символов.');
      requireValue(currencyCodes.has(currency), 'Введите действующий код валюты ISO 4217, например USD, RUB или AED.');
      requireValue(positive(body.deposit) && body.deposit <= Number.MAX_SAFE_INTEGER, 'Введите положительную сумму в пределах точности терминала.');
      const result = account(name, currency, body.deposit);
      commit(next => next.accounts.push(result));
      return result;
    },
    async details(id) {
      const before = get(id);
      const data = await prices(before.positions, before.currency);
      const item = get(id);
      const positions = item.positions.map(position => {
        const { quote, conversion } = data[position.symbol] ?? {};
        const mark = quote ? executionPrice(position, quote.price, true) : null;
        const pnlQuote = mark !== null ? profit(position, mark, 1) : null;
        const pnl = pnlQuote !== null && conversion ? pnlQuote * conversion.rate : null;
        const estimatedPnl = pnl === null && pnlQuote !== null && positive(position.entryRate) ? pnlQuote * position.entryRate : null;
        return {
          ...position, price: mark, quoteTime: quote?.time ?? null, pnl, pnlQuote, estimatedPnl,
          quoteCurrency: byId[position.symbol].currency, rateDate: conversion?.date ?? null,
        };
      });
      const totalPnl = positions.some(row => row.pnl === null) ? null : positions.reduce((sum, row) => sum + row.pnl, 0);
      const estimatedTotalPnl = totalPnl === null && positions.every(row => Number.isFinite(row.pnl ?? row.estimatedPnl))
        ? positions.reduce((sum, row) => sum + (row.pnl ?? row.estimatedPnl), 0) : null;
      const margin = reserved(item);
      return { ...item, positions, totalPnl, estimatedTotalPnl, margin, available: item.balance - margin,
        equity: totalPnl === null ? null : item.balance + totalPnl };
    },
    async submit(id, body) {
      const item = get(id);
      const requestId = body.requestId ?? randomUUID();
      requireValue(typeof requestId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestId), 'Неверный идентификатор заявки.');
      const priorOrder = target => [...target.orders, ...target.positions, ...target.history].find(row => row.id === requestId);
      const existing = priorOrder(item);
      if (existing) return existing;
      const instrument = Object.hasOwn(byId, body.symbol) ? byId[body.symbol] : null;
      requireValue(instrument, 'Выберите инструмент.');
      requireValue(['buy', 'sell'].includes(body.side) && ['market', 'limit', 'stop'].includes(body.type), 'Проверьте направление и тип заявки.');
      requireValue(positive(body.quantity) && body.quantity <= Number.MAX_SAFE_INTEGER, 'Введите положительный объём.');
      requireValue(instrument.group === 'Forex' || Number.isSafeInteger(body.quantity), 'Количество акций должно быть целым.');
      const [quote, conversion] = await Promise.all([getQuote(instrument.id), getRate(instrument.currency, item.currency)]);
      const accepted = priorOrder(get(id));
      if (accepted) return accepted;
      requireValue(quote && !quote.stale, 'Котировка недоступна. Повторите попытку после обновления данных.');
      requireValue(conversion, `Нет курса ${instrument.currency}/${item.currency} для расчёта сделки.`);
      const contract = instrument.contract?.accountCurrency === item.currency ? instrument.contract : null;
      const dealingPrice = executionPrice({ side: body.side, contract }, quote.price);
      const trigger = body.type === 'market' ? null : body.trigger;
      if (body.type !== 'market') {
        requireValue(positive(trigger), 'Укажите цену срабатывания.');
        const relative = (trigger - dealingPrice) * direction(body.side);
        requireValue(body.type === 'limit' ? relative < 0 : relative > 0, 'Цена заявки должна быть по другую сторону текущей котировки для выбранного типа.');
      } else {
        requireValue(quote.executable, 'Рынок закрыт или котировка устарела. Рыночное исполнение недоступно.');
      }
      const order = {
        id: requestId, symbol: instrument.id, side: body.side, type: body.type, quantity: body.quantity,
        contract, trigger, stopLoss: body.stopLoss ?? null, takeProfit: body.takeProfit ?? null,
        created: Date.now(), startQuoteTime: quote.time,
      };
      for (const level of ['stopLoss', 'takeProfit']) {
        const key = level + 'Points';
        if (!Object.hasOwn(body, key)) continue;
        const points = body[key];
        requireValue(points === null || (Number.isSafeInteger(points) && points > 0), 'В новой заявке расстояние должно быть положительным целым числом пунктов.');
        order[key] = points;
        order[level] = levelPrice(order, level, trigger ?? dealingPrice, instrument, order.side);
      }
      requireValue([trigger, order.stopLoss, order.takeProfit].every(level => contractPrice(level, contract)), 'Цена должна соответствовать шагу контракта 0,00001.');
      const reference = trigger ?? executionPrice(order, quote.price, true);
      requireValue(order.stopLoss === null || (positive(order.stopLoss) && (order.stopLoss - reference) * direction(order.side) < 0), 'Проверьте цену стоп-лосса относительно цены входа.');
      requireValue(order.takeProfit === null || (positive(order.takeProfit) && (order.takeProfit - reference) * direction(order.side) > 0), 'Проверьте цену тейк-профита относительно цены входа.');
      commit(next => {
        const target = get(id, next);
        if (order.type === 'market') open(target, order, quote, conversion);
        else target.orders.unshift(order);
      });
      return order;
    },
    async editPosition(id, data) {
      const { id: positionId, revision } = data;
      const position = get(id).positions.find(row => row.id === positionId);
      requireValue(position, 'Позиция уже закрыта или отсутствует.');
      const instrument = byId[position.symbol];
      const stopLoss = levelPrice(data, 'stopLoss', position.entry, instrument, position.side);
      const takeProfit = levelPrice(data, 'takeProfit', position.entry, instrument, position.side);
      requireValue(stopLoss === null || positive(stopLoss), 'Введите положительную цену стоп-лосса или очистите поле.');
      requireValue(takeProfit === null || positive(takeProfit), 'Введите положительную цену тейк-профита или очистите поле.');
      requireValue([stopLoss, takeProfit].every(level => contractPrice(level, position.contract)), 'Цена должна соответствовать шагу контракта 0,00001.');
      const stopChanged = stopLoss !== (position.stopLoss ?? null);
      const targetChanged = takeProfit !== (position.takeProfit ?? null);
      if (!stopChanged && !targetChanged) return;
      const previousRevision = position.protectionRevision ?? 0;
      requireValue(revision === previousRevision, 'Уровни уже изменились. Откройте редактирование заново.');

      const checkStop = stopChanged && stopLoss !== null;
      const checkTarget = targetChanged && takeProfit !== null;
      const quote = checkStop || checkTarget ? await getQuote(position.symbol) : null;
      const current = get(id).positions.find(row => row.id === positionId);
      requireValue(current, 'Позиция уже закрыта.');
      if ((current.stopLoss ?? null) === stopLoss && (current.takeProfit ?? null) === takeProfit) return;
      requireValue((current.protectionRevision ?? 0) === previousRevision, 'Уровни уже изменились. Откройте редактирование заново.');
      if (checkStop || checkTarget) {
        requireValue(quote?.executable, 'Для установки или переноса уровня нужна актуальная котировка открытого рынка.');
        const move = direction(position.side);
        const mark = executionPrice(position, quote.price, true);
        const currentPrice = mark.toFixed(instrument.digits);
        if (checkStop) requireValue((stopLoss - mark) * move < 0,
          `Стоп-лосс должен быть ${move > 0 ? 'ниже' : 'выше'} текущей цены ${currentPrice}.`);
        if (checkTarget) requireValue((takeProfit - mark) * move > 0,
          `Тейк-профит должен быть ${move > 0 ? 'выше' : 'ниже'} текущей цены ${currentPrice}.`);
      }

      commit(next => {
        const current = get(id, next).positions.find(row => row.id === positionId);
        current.stopLoss = stopLoss;
        current.takeProfit = takeProfit;
        if (Object.hasOwn(data, 'stopLossPoints')) current.stopLossPoints = data.stopLossPoints;
        else delete current.stopLossPoints;
        if (Object.hasOwn(data, 'takeProfitPoints')) current.takeProfitPoints = data.takeProfitPoints;
        else delete current.takeProfitPoints;
        if (stopChanged) current.stopLossQuoteTime = checkStop ? quote.time : null;
        if (targetChanged) current.takeProfitQuoteTime = checkTarget ? quote.time : null;
        current.protectionRevision = previousRevision + 1;
      });
    },
    async close(id, positionId) {
      const item = get(id);
      const position = item.positions.find(row => row.id === positionId);
      requireValue(position, 'Позиция уже закрыта или отсутствует.');
      const [quote, conversion] = await Promise.all([getQuote(position.symbol), getRate(byId[position.symbol].currency, item.currency)]);
      requireValue(quote?.executable, 'Для закрытия нужна актуальная котировка открытого рынка.');
      requireValue(conversion, 'Курс пересчёта результата недоступен.');
      commit(next => {
        const target = get(id, next);
        const current = target.positions.find(row => row.id === positionId);
        requireValue(current, 'Позиция уже закрыта.');
        close(target, current, quote, conversion, 'Закрыто вручную');
      });
    },
    cancel(id, orderId) {
      commit(next => {
        const item = get(id, next);
        const order = item.orders.find(row => row.id === orderId);
        requireValue(order, 'Заявка уже исполнена, отменена или отсутствует.');
        cancel(item, order, 'cancelled', 'Отменено вручную');
      });
    },
  };
}
