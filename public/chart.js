const colors = {
  up: '#38cda4', down: '#ed7086', grid: '#202a3b', axes: '#8998b4',
  crosshair: '#63728e', badge: '#323e59', label: '#edf2ff',
  sma: '#f1bb68', ema: '#86a9ff', rsi: '#b598fc', drawing: '#e7acfc',
};
const defaultBars = 72;
const minimumBars = 8;
const timezone = 'Europe/Saratov';
const clock = new Intl.DateTimeFormat('ru-RU', { timeZone: timezone, hour: '2-digit', minute: '2-digit' });
const date = new Intl.DateTimeFormat('ru-RU', { timeZone: timezone, day: 'numeric', month: 'short' });
const quantity = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const compactQuantity = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });
const zoomStep = 1.25;
const periodMillis = { '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '1d': 86_400_000 };
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function calculateIndicators(candles) {
  const sma = [];
  const ema = [];
  const rsi = [];
  let sum = 0;
  let emaSeed = 0;
  let averageGain = 0;
  let averageLoss = 0;
  for (const [i, candle] of candles.entries()) {
    const close = candle.close;
    sum += close - (i >= 20 ? candles[i - 20].close : 0);
    sma.push(i >= 19 ? sum / 20 : null);

    if (i < 50) emaSeed += close;
    ema.push(i === 49 ? emaSeed / 50 : i >= 50 ? ema[i - 1] + (close - ema[i - 1]) * 2 / 51 : null);

    const change = i ? close - candles[i - 1].close : 0;
    const gain = Math.max(0, change);
    const loss = Math.max(0, -change);
    averageGain = i <= 14 ? averageGain + gain / 14 : (averageGain * 13 + gain) / 14;
    averageLoss = i <= 14 ? averageLoss + loss / 14 : (averageLoss * 13 + loss) / 14;
    rsi.push(i < 14 ? null : averageLoss ? 100 - 100 / (1 + averageGain / averageLoss) : averageGain ? 100 : 50);
  }
  return { sma, ema, rsi };
}

function stored(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* The chart still works when browser storage is disabled. */ }
}

function lowerBound(data, time) {
  let first = 0;
  let end = data.length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    if (data[middle].time < time) first = middle + 1;
    else end = middle;
  }
  return first;
}

function candleIndex(data, time, period) {
  const index = lowerBound(data, time);
  if (index === 0) return (time - data[0].time) / period;
  if (index === data.length) return index - 1 + (time - data[index - 1].time) / period;
  const before = data[index - 1].time;
  const after = data[index].time;
  return index - 1 + (time - before) / (after - before);
}

function distance(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length ? clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / length, 0, 1) : 0;
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

export function candleChart(canvas, ohlc, hint, tools, volumeStatus) {
  const ctx = canvas.getContext('2d');
  const indicatorKey = 'sttrader-chart-indicators';
  const drawingKey = () => 'sttrader-chart-lines:' + symbol;
  const indicators = { sma: false, ema: false, rsi: false, volume: true, ...stored(indicatorKey, {}) };
  let data = [];
  let hasVolume = false;
  let positions = [];
  let computed = calculateIndicators(data);
  let live = null;
  let digits = 5;
  let period = '15m';
  let symbol = null;
  let lines = [];
  let tool = null;
  let anchor = null;
  let cursor = null;
  let drag = null;
  let count = defaultBars;
  let offset = 0;
  let bounds = null;

  function line(x1, y1, x2, y2, color) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  function label(text, x, y, color = colors.axes) {
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function plot(values, from, to, x, y, color) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    let active = false;
    for (let i = from; i < to; i++) {
      if (values[i] === null) {
        active = false;
        continue;
      }
      if (active) ctx.lineTo(x(i - from), y(values[i]));
      else ctx.moveTo(x(i - from), y(values[i]));
      active = true;
    }
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  function renderOhlc(index) {
    const candle = data[index];
    if (!candle) {
      ohlc.replaceChildren();
      return;
    }
    const series = [
      ['O', candle.open], ['H', candle.high], ['L', candle.low], ['C', candle.close],
    ];
    if (indicators.sma) series.push(['SMA 20', computed.sma[index], 'sma']);
    if (indicators.ema) series.push(['EMA 50', computed.ema[index], 'ema']);
    ohlc.replaceChildren(...series.map(([key, amount, css]) => {
      const node = document.createElement('span');
      const value = document.createElement('b');
      if (css) node.className = css;
      value.textContent = amount == null ? '—' : amount.toFixed(digits);
      node.append(key + ' ', value);
      return node;
    }));
  }

  function drawingPoints(drawing, layout) {
    if (drawing.type === 'horizontal') {
      const y = layout.y(drawing.price);
      return [{ x: layout.left, y }, { x: layout.right, y }];
    }
    const point = value => ({
      x: layout.x(candleIndex(data, value.time, periodMillis[period]) - layout.from),
      y: layout.y(value.price),
    });
    return [point(drawing.a), point(drawing.b)];
  }

  function drawAnnotations(layout, point) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(layout.left, layout.top, layout.right - layout.left, layout.priceBottom - layout.top);
    ctx.clip();
    for (const drawing of lines) {
      const [a, b] = drawingPoints(drawing, layout);
      ctx.lineWidth = tool === 'erase' && cursor && distance(cursor, a, b) < 9 ? 3 : 1.5;
      line(a.x, a.y, b.x, b.y, colors.drawing);
      if (drawing.type === 'horizontal') label(drawing.price.toFixed(digits), layout.left + 5, a.y - 5, colors.drawing);
    }
    const preview = point && (tool === 'horizontal' ? { type: 'horizontal', price: point.price } :
      tool === 'trend' && anchor ? { type: 'trend', a: anchor, b: point } : null);
    if (preview) {
      const [a, b] = drawingPoints(preview, layout);
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 3]);
      line(a.x, a.y, b.x, b.y, colors.drawing);
    }
    if (tool === 'trend' && anchor) {
      const [point] = drawingPoints({ type: 'trend', a: anchor, b: anchor }, layout);
      ctx.fillStyle = colors.drawing;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawRsi(layout, hover) {
    const { left, right, bottom, volumeBottom, x, from, end } = layout;
    const top = volumeBottom + 8;
    const y = value => top + (100 - value) / 100 * (bottom - top);
    ctx.fillStyle = '#b598fc13';
    ctx.fillRect(left, y(70), right - left, y(30) - y(70));
    for (const level of [30, 70]) {
      line(left, y(level), right, y(level), colors.grid);
      label(String(level), right + 6, y(level) + 4);
    }
    line(left, volumeBottom, right, volumeBottom, colors.grid);
    plot(computed.rsi, from, end, x, y, colors.rsi);
    const value = computed.rsi[hover];
    label(`RSI 14  ${value == null ? '—' : value.toFixed(1)}`, left + 6, top + 8, colors.rsi);
  }

  function drawVolume(layout, candles, hover, width) {
    const { left, right, priceBottom, volumeBottom, x, from } = layout;
    const top = priceBottom + 17;
    const maximum = Math.max(0, ...candles.map(candle => Number.isFinite(candle.volume) ? candle.volume : 0));
    const base = volumeBottom - 2;
    line(left, priceBottom, right, priceBottom, colors.grid);
    line(left, (top + base) / 2, right, (top + base) / 2, colors.grid);
    for (const [index, candle] of candles.entries()) {
      if (!(candle.volume > 0) || !Number.isFinite(candle.volume)) continue;
      const height = Math.max(1, candle.volume / maximum * (base - top));
      ctx.fillStyle = candle.close >= candle.open ? colors.up : colors.down;
      ctx.globalAlpha = from + index === hover ? .95 : .58;
      ctx.fillRect(x(index) - width / 2, base - height, width, height);
    }
    ctx.globalAlpha = 1;
    const value = data[hover]?.volume;
    const caption = Number.isFinite(value) ? `Объём  ${quantity.format(value)}` : 'Объём  —';
    label(caption, left + 6, priceBottom + 12, colors.label);
    if (maximum > 0) label(compactQuantity.format(maximum), right + 6, top + 2);
    label('0', right + 6, base);
  }

  function updateVolumeStatus() {
    if (volumeStatus) volumeStatus.hidden = !indicators.volume || !data.length || hasVolume;
  }

  function drawPositions(layout) {
    const { left, right, top, priceBottom, from, end, x, y } = layout;
    const labels = [];
    for (const position of positions) {
      const entered = position.entryQuoteTime ?? position.opened;
      const levels = [
        [position.entry, entered, position.side === 'buy' ? '#86a9ff' : '#fb7b92', 'Вход', true],
        [position.stopLoss, position.stopLossQuoteTime ?? entered, '#fb7b92', 'SL', false],
        [position.takeProfit, position.takeProfitQuoteTime ?? entered, '#39d6ac', 'TP', false],
      ];
      for (const [price, time, color, caption, entry] of levels) {
        if (!Number.isFinite(price) || !Number.isFinite(time) || (offset && time > data[end - 1].time + periodMillis[period])) continue;
        const height = y(price);
        if (height < top || height > priceBottom) continue;
        const coordinate = x(candleIndex(data, time, periodMillis[period]) - from);
        const start = clamp(coordinate, left, right - 4);
        ctx.setLineDash(entry ? [6, 3] : [2, 4]);
        ctx.lineWidth = entry ? 1.5 : 1;
        line(start, height, right, height, color);
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        if (entry && coordinate >= left) {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(start, height, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
        labels.push({ height, color, caption: `${caption} ${price.toFixed(digits)}`, entry });
      }
    }
    labels.sort((first, second) => Number(second.entry) - Number(first.entry));
    return labels;
  }

  function drawPriceTags(tags, layout, width) {
    const { right, top, priceBottom } = layout;
    const gap = 19;
    const first = top + 8;
    const last = priceBottom - 8;
    const placed = [];
    for (const tag of tags) {
      const desired = clamp(tag.height, first, last);
      const candidates = [desired, ...placed.flatMap(other => [other.center - gap, other.center + gap])];
      const center = candidates
        .filter(candidate => candidate >= first && candidate <= last && placed.every(other => Math.abs(other.center - candidate) >= gap - .01))
        .sort((a, b) => Math.abs(a - desired) - Math.abs(b - desired))[0];
      if (center !== undefined) placed.push({ ...tag, center });
    }

    for (const { height, center, color, caption, background = '#202b40' } of placed) {
      if (Math.abs(height - center) > .5) line(right, height, right + 6, center, color);
      ctx.fillStyle = background;
      ctx.fillRect(right + 6, center - 8, width - right - 6, 16);
      label(caption, right + 10, center + 4, color);
    }
  }

  function draw() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    bounds = null;
    if (!width || !height) return;
    const resolution = window.devicePixelRatio || 1;
    const pixelWidth = Math.round(width * resolution);
    const pixelHeight = Math.round(height * resolution);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    ctx.setTransform(resolution, 0, 0, resolution, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.font = '11px "IBM Plex Mono", Consolas, monospace';
    ctx.lineWidth = 1;

    const left = 9;
    const axisWidth = positions.reduce((maximum, position) => {
      const sample = Math.max(position.entry, position.stopLoss ?? 0, position.takeProfit ?? 0);
      return Math.max(maximum, ctx.measureText(`Вход ${sample.toFixed(digits)}`).width + 15);
    }, 65);
    const right = width - axisWidth;
    const top = 36;
    const bottom = height - 27;
    const volumeBottom = indicators.rsi ? bottom - clamp((bottom - top) * .25, 54, 95) : bottom;
    const hasVolumePanel = indicators.volume && hasVolume;
    const priceBottom = hasVolumePanel ? volumeBottom - clamp((bottom - top) * .20, 42, 84) : volumeBottom;
    const plotWidth = right - left;
    const plotHeight = priceBottom - top;
    if (plotWidth < 40 || plotHeight < 60) return;
    const end = data.length - offset;
    const from = Math.max(0, end - count);
    const candles = data.slice(from, end);
    const step = plotWidth / Math.max(candles.length, 1);
    const currentPrice = offset === 0 ? live?.price : null;
    const overlay = ['sma', 'ema'].filter(name => indicators[name]);
    const additional = overlay.flatMap(name => computed[name].slice(from, end).filter(Number.isFinite));
    let min = Math.min(...candles.map(candle => candle.low), currentPrice ?? Infinity, ...additional);
    let max = Math.max(...candles.map(candle => candle.high), currentPrice ?? -Infinity, ...additional);
    const priceRange = Math.max(max - min, 10 ** -digits * 5);
    if (candles.length && offset === 0) {
      const levels = positions.flatMap(position => [position.entry, position.stopLoss, position.takeProfit]).filter(Number.isFinite);
      min = Math.min(min, ...levels);
      max = Math.max(max, ...levels);
    }
    const range = Math.max(max - min, priceRange);
    const high = max + range * .08;
    const span = range * 1.26;
    const y = price => top + (high - price) / span * plotHeight;
    const priceAt = position => high - (position - top) / plotHeight * span;
    const x = index => left + (index + .5) * step;
    if (candles.length) bounds = { step, left, right, top, bottom, priceBottom, volumeBottom, from, end, x, y, priceAt };

    for (let i = 0; i <= 5; i++) {
      const vertical = top + i / 5 * plotHeight;
      line(left, vertical, right, vertical, colors.grid);
      if (candles.length) label(priceAt(vertical).toFixed(digits), right + 6, vertical + 4);
    }
    const columns = Math.max(2, Math.floor(plotWidth / 83));
    for (let i = 0; i <= columns; i++) {
      const horizontal = left + i / columns * plotWidth;
      line(horizontal, top, horizontal, bottom, colors.grid);
      if (i < columns && candles.length) {
        const candle = candles[Math.floor(i / columns * candles.length)];
        label(period === '1d' || period === '1h' ? date.format(candle.time) : clock.format(candle.time), horizontal + 2, bottom + 17);
      }
    }
    line(right, 0, right, bottom, colors.grid);
    if (!candles.length) {
      renderOhlc(-1);
      return;
    }

    const barWidth = clamp(step * .65, .75, 12);
    for (const [index, candle] of candles.entries()) {
      const coordinate = x(index);
      const color = candle.close >= candle.open ? colors.up : colors.down;
      const open = y(candle.open);
      const close = y(candle.close);
      line(coordinate, y(candle.high), coordinate, y(candle.low), color);
      ctx.fillStyle = color;
      ctx.fillRect(coordinate - barWidth / 2, Math.min(open, close), barWidth, Math.max(Math.abs(close - open), 1.4));
    }
    for (const name of overlay) plot(computed[name], from, end, x, y, colors[name]);
    const tags = [];
    if (currentPrice != null) {
      const priceY = y(currentPrice);
      ctx.setLineDash([4, 4]);
      line(left, priceY, right, priceY, colors.up);
      ctx.setLineDash([]);
      tags.push({ height: priceY, caption: currentPrice.toFixed(digits), color: '#a3f6da', background: '#20624f' });
    }
    drawAnnotations(bounds, cursor && chartPoint(cursor));
    tags.push(...drawPositions(bounds));
    const hover = cursor && cursor.x >= left && cursor.x < right && cursor.y >= top && cursor.y < bottom ?
      from + Math.floor((cursor.x - left) / step) : null;
    if (hasVolumePanel) drawVolume(bounds, candles, hover ?? end - 1, barWidth);
    if (indicators.rsi) drawRsi(bounds, hover ?? end - 1);
    if (hover !== null) {
      const crossX = x(hover - from);
      ctx.setLineDash([4, 4]);
      line(crossX, top, crossX, bottom, colors.crosshair);
      line(left, cursor.y, right, cursor.y, colors.crosshair);
      ctx.setLineDash([]);
      if (cursor.y < priceBottom) {
        tags.push({ height: cursor.y, caption: priceAt(cursor.y).toFixed(digits), color: colors.label, background: colors.badge });
      }
      const caption = `${date.format(data[hover].time)} ${clock.format(data[hover].time)}`;
      const tagWidth = ctx.measureText(caption).width + 12;
      const tagX = clamp(crossX - tagWidth / 2, left, right - tagWidth);
      ctx.fillStyle = colors.badge;
      ctx.fillRect(tagX, bottom + 1, tagWidth, 21);
      label(caption, tagX + 6, bottom + 15, colors.label);
    }
    drawPriceTags(tags, bounds, width);
    renderOhlc(hover ?? end - 1);
  }

  function chartPoint(position) {
    if (!bounds || position.x < bounds.left || position.x >= bounds.right ||
        position.y < bounds.top || position.y >= bounds.priceBottom) return null;
    const index = bounds.from + Math.floor((position.x - bounds.left) / bounds.step);
    return { time: data[index].time, price: Number(bounds.priceAt(position.y).toFixed(digits)) };
  }

  const maxOffset = () => Math.max(0, data.length - minimumBars);
  function pan(bars) {
    offset = clamp(bars, 0, maxOffset());
    draw();
  }

  function zoom(direction, ratio = 1) {
    if (data.length <= minimumBars) return;
    const size = bounds ? bounds.end - bounds.from : Math.min(count, data.length);
    const next = clamp(Math.round(size * (direction > 0 ? zoomStep : 1 / zoomStep)), minimumBars, data.length);
    if (next === size) return;
    const end = data.length - offset;
    count = next;
    pan(clamp(Math.round(data.length - end + (1 - ratio) * (size - next)), 0, data.length - next));
  }

  function reset() {
    offset = 0;
    count = defaultBars;
    cursor = null;
    draw();
  }

  function setTool(next, repaint = true) {
    tool = next;
    anchor = null;
    if (tool) canvas.dataset.tool = tool;
    else delete canvas.dataset.tool;
    for (const button of tools.querySelectorAll('button[data-tool]')) button.setAttribute('aria-pressed', button.dataset.tool === tool);
    updateHint();
    if (repaint) draw();
  }

  function updateHint() {
    const messages = {
      horizontal: 'Щёлкните на графике на нужном уровне цены.',
      trend: anchor ? 'Выберите вторую точку трендовой линии.' : 'Выберите первую точку трендовой линии.',
      erase: 'Щёлкните по линии, которую хотите удалить.',
    };
    hint.hidden = !tool;
    hint.textContent = tool ? messages[tool] : '';
  }

  function drawAt(position) {
    const point = chartPoint(position);
    if (!point) return;
    if (tool === 'erase') {
      const hit = lines.findLastIndex(drawing => distance(position, ...drawingPoints(drawing, bounds)) < 9);
      if (hit < 0) return;
      lines.splice(hit, 1);
    } else if (tool === 'horizontal') {
      lines.push({ type: 'horizontal', price: point.price });
    } else if (!anchor) {
      anchor = point;
      updateHint();
      draw();
      return;
    } else {
      lines.push({ type: 'trend', a: anchor, b: point });
    }
    save(drawingKey(), lines);
    setTool(null);
  }

  const pointer = event => {
    const box = canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const resize = new ResizeObserver(draw);
  resize.observe(canvas);
  canvas.addEventListener('pointermove', event => {
    cursor = pointer(event);
    if (drag && !tool) pan(drag.offset + Math.round((event.clientX - drag.x) / drag.step));
    else draw();
  });
  canvas.addEventListener('pointerleave', () => { cursor = null; draw(); });
  canvas.addEventListener('pointerdown', event => {
    if (!bounds || event.button !== 0 || !event.isPrimary) return;
    drag = { x: event.clientX, y: event.clientY, offset, step: bounds.step };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointerup', event => {
    if (drag && tool && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 9) drawAt(pointer(event));
  });
  canvas.addEventListener('lostpointercapture', () => { drag = null; });
  canvas.addEventListener('dblclick', () => { if (!tool) reset(); });
  canvas.addEventListener('wheel', event => {
    if (!bounds || event.ctrlKey || event.metaKey || !event.deltaY) return;
    event.preventDefault();
    const position = pointer(event);
    zoom(Math.sign(event.deltaY), clamp((position.x - bounds.left) / (bounds.right - bounds.left), 0, 1));
  }, { passive: false });
  canvas.addEventListener('keydown', event => {
    const actions = {
      '+': () => zoom(-1), '=': () => zoom(-1), '-': () => zoom(1),
      ArrowLeft: () => pan(offset + 5), ArrowRight: () => pan(offset - 5), Home: reset, Escape: () => setTool(null),
    };
    if (Object.hasOwn(actions, event.key)) {
      event.preventDefault();
      actions[event.key]();
    }
  });

  return {
    set(candles, quote, precision, frame, instrument, resetView = false, openPositions = []) {
      const lastVisible = offset && data.at(-1 - offset)?.time;
      if (symbol !== instrument) {
        symbol = instrument;
        const saved = stored(drawingKey(), []);
        lines = Array.isArray(saved) ? saved : [];
        setTool(null, false);
      }
      if (data !== candles) {
        data = candles;
        computed = calculateIndicators(data);
        hasVolume = data.some(candle => Number.isFinite(candle.volume) && candle.volume > 0);
        updateVolumeStatus();
      }
      live = quote;
      positions = openPositions;
      digits = precision;
      period = frame;
      if (resetView) {
        setTool(null, false);
        reset();
      } else {
        if (lastVisible && data.length) offset = data.length - 1 - lowerBound(data, lastVisible);
        offset = clamp(offset, 0, maxOffset());
        draw();
      }
    },
    zoom,
    reset,
    toggleTool(next) { setTool(tool === next ? null : next); },
    hasIndicator(name) { return indicators[name]; },
    setIndicator(name, enabled) {
      indicators[name] = enabled;
      save(indicatorKey, indicators);
      if (name === 'volume') updateVolumeStatus();
      draw();
    },
  };
}
