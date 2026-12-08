export const eurusdStandardRub = Object.freeze({
  name: 'БКС Форекс · Стандартный',
  date: '2026-12-08',
  accountCurrency: 'RUB',
  leverage: 40,
  contractUnits: 100_000,
  currency: 'EUR',
  spreadPips: 1.4,
  pipSize: .0001,
  tickSize: .00001,
  longAdjustment: -.69,
  shortAdjustment: .005,
  commission: 0,
});

export function executionPrice(position, mid, liquidating = false) {
  const { contract } = position;
  if (!contract) return mid;
  const direction = (position.side === 'buy' ? 1 : -1) * (liquidating ? -1 : 1);
  const price = mid + contract.spreadPips * contract.pipSize / 2 * direction;
  return Number((Math.round(price / contract.tickSize) * contract.tickSize).toFixed(8));
}

export function contractPrice(level, contract) {
  if (level === null || !contract) return true;
  const ticks = level / contract.tickSize;
  return Math.abs(Math.round(ticks) - ticks) < 1e-6;
}
