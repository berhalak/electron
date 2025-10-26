import {Enumerable, from} from 'fromit';
import fs from 'fs';
import path from 'path';
import {memoize} from 'lodash-es';
import {Worker, isMainThread, parentPort, workerData} from 'worker_threads';

const DANE_DIR = './dane';

export interface Candle {
  ticker: string;
  date: string; // YYYYMMDD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

type Func<A, T> = (arg: A) => T;
type Action<T> = () => T;

/**
 * Reads candles for a given ticker
 */
export function candles(ticker: string): Candle[] {
  const filePath = path.join(DANE_DIR, `${ticker}.txt`);
  return from(fs.readFileSync(filePath, {encoding: 'utf-8'}).split('\n'))
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .skip(1) // skip header
    .map(line => {
      // Line is 3RG,D,20120316,000000,12.42,12.46,12.11,12.45,8995,0
      const [ticker, , date, , open, high, low, close, volume] = line.split(',');
      return {
        ticker,
        date,
        open: parseFloat(open),
        high: parseFloat(high),
        low: parseFloat(low),
        close: parseFloat(close),
        volume: parseInt(volume, 10)
      } as Candle;
    }).toArray();
}

const ccandles = memoize(candles);

function candleMap(ticker: string, reader: Func<string, Candle[]>): Map<string, Candle> {
  const map = new Map<string, Candle>();
  for (const candle of reader(ticker)) {
    map.set(candle.date, candle);
  }
  return map;
}

const memoizedCandles = memoize((ticker: string) => candleMap(ticker, ccandles));


export function readAllTickers() {
  return from(fs.readdirSync(DANE_DIR))
    .filter(file => file.endsWith('.txt'))
    .map(file => path.basename(file, '.txt'))
    .filter(ticker => ticker !== 'bfta')
    .toArray();
}

const allTickers = fromFile('tickers.json', readAllTickers);

console.log(`Loaded ${allTickers.length} tickers from ${DANE_DIR}`);

export function readAllDates() {
  return from(allTickers.flatMap(ticker =>
    ccandles(ticker).map(c => c.date)
  )).distinct().sort().reverse().toArray();
}

// const allDates = fromFile('dates.json', readAllDates);


function fromFile<T>(file: string, fn: Action<T>): T {
  const filePath = path.join(DANE_DIR, file);

  if (fs.existsSync(filePath)) {
    const data = fs.readFileSync(filePath, {encoding: 'utf-8'});
    return JSON.parse(data);
  }
  const result = fn();
  fs.writeFileSync(filePath, JSON.stringify(result, null, 2), {encoding: 'utf-8'});
  return result;
}


function candleForDate(ticker: string, date: Tick): Candle | null {
  const all = memoizedCandles(ticker);
  const candle = all.get(date.valueOf());
  if (candle) {
    return candle;
  }
  let prev = date.prev();
  while (prev) {
    const c = all.get(prev.valueOf());
    if (c) {
      return c;
    }
    prev = prev.prev();
  }
  return null;
}


function read(ticker: string, start: Tick, count?: number) {
  return from(start.iterate(count)).map(t => candleForDate(ticker, t))
    .takeWhile(c => c !== null).toArray() as Candle[];
}


class Tick {

  private readonly _index: number;

  private static _allDates: string[] | null = null;

  static get allDates(): string[] {
    if (!this._allDates) {
      this._allDates = fromFile('dates.json', readAllDates);
    }
    return this._allDates;
  }

  constructor(index: number) {
    this._index = index;
  }

  static current(): Tick {
    return new Tick(0);
  }

  static from(date: string): Tick {
    const index = this.allDates.indexOf(date);
    if (index >= 0) {
      return new Tick(index);
    }
    throw new Error(`Date ${date} not found`);
  }

  valueOf(): string {
    return Tick.allDates[this._index];
  }

  toString(): string {
    return this.valueOf();
  }

  at(index: number): Tick {
    return new Tick(this._index + index);
  }

  prevMonthEnd(): Tick | null {
    const currentDate = Tick.allDates[this._index];
    const currentYear = parseInt(currentDate.slice(0, 4), 10);
    const currentMonth = parseInt(currentDate.slice(4, 6), 10);
    for (let i = this._index + 1; i < Tick.allDates.length; i++) {
      const date = Tick.allDates[i];
      const year = parseInt(date.slice(0, 4), 10);
      const month = parseInt(date.slice(4, 6), 10);
      if (year < currentYear || (year === currentYear && month < currentMonth)) {
        return new Tick(i);
      }
    }
    return null;
  }

  prevYearEnd(): Tick | null {
    const currentDate = Tick.allDates[this._index];
    const currentYear = parseInt(currentDate.slice(0, 4), 10);
    for (let i = this._index + 1; i < Tick.allDates.length; i++) {
      const date = Tick.allDates[i];
      const year = parseInt(date.slice(0, 4), 10);
      if (year < currentYear) {
        return new Tick(i);
      }
    }
    return null;
  }

  prev(): Tick | null {
    if (this._index + 1 < Tick.allDates.length) {
      return new Tick(this._index + 1);
    }
    return null;
  }

  next(): Tick | null {
    if (this._index - 1 >= 0) {
      return new Tick(this._index - 1);
    }
    return null;
  }

  iterate(count?: number): Enumerable<Tick> {
    let current: Tick | null = this;
    return from(function*() {
      while (current) {
        if (count !== undefined && count <= 0) {
          break;
        }
        if (count !== undefined) {
          count--;
        }
        yield current;
        current = current.prev();
      }
    }());
  }
}


interface Entry {
  ticker: string;
  date: string; // YYYYMMDD
  volume: number;
  market: number;
  low: number;
  high: number;
  close: number;
  open: number;
  ath: number;
  distance: number;
  z1: number;
  z3: number;
  z6: number;
  z12: number;
  z24: number;
  z36: number;
  points: number;
  currentPlace: number;
  previousPlace: number | null;
  avgPlace: number;
  daysInTop20: number;
}

const ta = {
  close: (ticker: string, start: Tick, count?: number) => {
    return read(ticker, start, count).map(c => c.close);
  },
  high: (ticker: string, start: Tick, count?: number) => {
    return read(ticker, start, count).map(c => c.high);
  },
  low: (ticker: string, start: Tick, count?: number) => {
    return read(ticker, start, count).map(c => c.low);
  },
  open: (ticker: string, start: Tick, count?: number) => {
    return read(ticker, start, count).map(c => c.open);
  },
  volume: (ticker: string, start: Tick, count?: number) => {
    return read(ticker, start, count).map(c => c.volume);
  },
  sma10: (ticker: string, start: Tick, count?: number) => {
    const closes = ta.close(ticker, start, count);
    const result: number[] = [];
    for (let i = 0; i < closes.length; i++) {
      if (i < 10 - 1) {
        result.push(NaN);
      } else {
        const sum = closes.slice(i - 10 + 1, i + 1).reduce((a, b) => a + b, 0);
        result.push(sum / 10);
      }
    }
    return result;
  },
  ath: (ticker: string, start: Tick, count?: number) => {
    const highs = ta.high(ticker, start, count);
    return Math.max(...highs);
  },
  distance: (ticker: string, start: Tick, count?: number) => {
    const closes = ta.close(ticker, start, count);
    const ath = ta.ath(ticker, start, count);
    return closes.map(c => Math.abs((c - ath) / ath));
  },
};

function buildMonthList(tick: Tick): Entry[] {
  const all = from(allTickers).map(ticker => {
    const candle = candleForDate(ticker, tick);
    if (!candle) {
      return null;
    }
    const ath = Math.max(...ta.high(ticker, tick, 52 * 5 * 10));
    const distance = Math.abs((candle.close - ath) / ath);

    const c1 = ta.sma10(ticker, tick, 20).at(-1);
    const c3 = ta.sma10(ticker, tick, 60).at(-1);
    const c6 = ta.sma10(ticker, tick, 120).at(-1);
    const c12 = ta.sma10(ticker, tick, 240).at(-1);
    const c24 = ta.sma10(ticker, tick, 480).at(-1);
    const c36 = ta.sma10(ticker, tick, 720).at(-1);
    const c48 = ta.sma10(ticker, tick, 960).at(-1);
    const c60 = ta.sma10(ticker, tick, 1200).at(-1);
    const c72 = ta.sma10(ticker, tick, 1440).at(-1);

    // If any of it is undefined, skip
    if ([c1, c3, c6, c12, c24, c36, c48, c60, c72].some(c => c === undefined)) {
      return null;
    }
    const z1 = (candle.close - c1!) / c1!;
    const z3 = (candle.close - c3!) / c3!;
    const z6 = (candle.close - c6!) / c6!;
    const z12 = (candle.close - c12!) / c12!;
    const z24 = (candle.close - c24!) / c24!;
    const z36 = (candle.close - c36!) / c36!;
    const z48 = (candle.close - c48!) / c48!;
    const z60 = (candle.close - c60!) / c60!;
    const z72 = (candle.close - c72!) / c72!;


    const points = (z36 > z24 ? 1 : 0) + (z24 > z12 ? 1 : 0) + (z12 > z6 ? 1 : 0) +
      (z6 > z3 ? 1 : 0) + (z3 > z1 ? 1 : 0) + (z48 > z36 ? 1 : 0) + (z60 > z48 ? 1 : 0) + (z72 > z60 ? 1 : 0);

    return {
      ticker,
      date: tick.valueOf(),
      volume: candle.volume,
      low: candle.low,
      high: candle.high,
      close: candle.close,
      open: candle.open,
      market: candle.close * candle.volume,
      ath,
      distance,
      z1: z1! * 100,
      z3: z3! * 100,
      z6: z6! * 100,
      z12: z12! * 100,
      z24: z24! * 100,
      z36: z36! * 100,
      currentPlace: 0,
      previousPlace: null,
      points,
    } as Entry;
  }).filter(e => e !== null).toArray() as Entry[];

  let sorted = from(all).sort((a, b) => {
    // First by points
    if (b.points !== a.points) {
      return b.points - a.points;
    }
    // Then by distance to ath
    if (a.distance !== b.distance) {
      const aDist = a.distance * 100;
      const bDist = b.distance * 100;
      // Round to nearest x * 20%
      const aRound = Math.round(aDist / 20) * 20;
      const bRound = Math.round(bDist / 20) * 20;
      if (aRound !== bRound) {
        return aRound - bRound;
      }
    }
    // Then by name
    return a.ticker.localeCompare(b.ticker);
  });

  // Only those with market per day above 50k
  sorted = sorted.filter(e => e.market >= 50000);

  // Only those with distance to ath below 10%
  sorted = sorted.filter(e => e.distance <= 0.1);

  // All must be positive in last 6 months
  sorted = sorted.filter(e => e.z1 > 0 && e.z3 > 0 && e.z6 > 0 && e.z12 > 0 && e.z24 > 0 && e.z36 > 0);

  // Limit to 20
  sorted = sorted.take(20);

  // Only 6 points or more
  sorted = sorted.filter(e => e.points >= 6);

  const result = sorted.toArray();

  result.forEach((e, i) => e.currentPlace = i + 1);

  result.forEach((e, i) => {
    e.avgPlace = e.currentPlace;
    e.daysInTop20 = 1;
  });

  return result;
}


function diskMemoized<T, K>(fn: Func<T, K>, prefix: string = 'aa'): Func<T, K> {
  return (arg: T) => {
    const key = (typeof arg === 'string' || typeof arg === 'number') ? String(arg) : JSON.stringify(arg);
    const cacheFile = path.join(DANE_DIR, `${prefix}-cache-${key}.json`);
    if (fs.existsSync(cacheFile)) {
      const data = fs.readFileSync(cacheFile, {encoding: 'utf-8'});
      return JSON.parse(data) as K;
    } else {
      const result = fn(arg);
      fs.writeFileSync(cacheFile, JSON.stringify(result, null, 2), {encoding: 'utf-8'});
      return result;
    }
  };
}


function buildMonthListCached(tick: Tick): Entry[] {
  const key = tick.valueOf();
  const cacheFile = path.join(DANE_DIR, `report-${key}.json`);
  if (fs.existsSync(cacheFile)) {
    const data = fs.readFileSync(cacheFile, {encoding: 'utf-8'});
    return JSON.parse(data) as Entry[];
  } else {
    const list = buildMonthList(tick);
    fs.writeFileSync(cacheFile, JSON.stringify(list, null, 2), {encoding: 'utf-8'});
    return list;
  }
}


function buildDiff(current: Entry[], previous: Entry[]): Entry[] {
  const prevMap = new Map<string, Entry>();
  for (const p of previous) {
    prevMap.set(p.ticker, p);
  }
  const combined: Entry[] = [];
  for (const c of current) {
    const p = prevMap.get(c.ticker);
    c.previousPlace = p ? p.currentPlace : null;
    combined.push(c);
    prevMap.delete(c.ticker);
  }
  // Add previous entries that are not in current
  for (const p of from(prevMap.values()).orderBy(p => p.currentPlace)) {
    const t = structuredClone(p);
    t.currentPlace = combined.length + 1;
    t.previousPlace = p.currentPlace;
    combined.push(t);
  }
  return combined;
}

export type MonthList = {date: string, list: Entry[]};

export type Report = MonthList[];

export function initialBank(amount: number = 100000, date: string): Log[] {
  return [{
    type: 'cash',
    total: amount,
    date,
  }];
}

export function buildReport(months: number, current: Tick = Tick.current()): Report {
  if (months) {
    const prevMonth = current.prevMonthEnd();
    if (!prevMonth) {
      throw new Error(`Not enough data to build report, ended at ${current}`);
    }
    const prev = buildReport(months - 1, prevMonth);
    const first = prev[0];
    const currentAth = buildMonthListCached(current);
    const diff = buildDiff(currentAth, first.list);

    // Fill out the avgPlace and daysInTop20
    for (const d of diff) {
      const prev = first.list.find(f => f.ticker === d.ticker);
      if (prev) {
        d.avgPlace = (d.avgPlace + prev.avgPlace) / 2;
        d.daysInTop20 = prev.daysInTop20 + 1;
      }
    }

    return [{date: current.toString(), list: diff}, ...prev];
  } else {
    const currentAth = buildMonthListCached(current);
    return [{date: current.toString(), list: currentAth}];
  }
}


export interface Log {
  type: 'buy' | 'sell' | 'cash';
  total: number;
  date: string; // YYYYMMDD
  ticker?: string;
  price?: number;
  volume?: number;
  commission?: number;
}

function readCash(log: Log[]): number {
  let cash = 0;
  for (const entry of log) {
    if (entry.type === 'cash') {
      cash += entry.total;
    } else if (entry.type === 'buy') {
      cash -= entry.total;
    } else if (entry.type === 'sell') {
      cash += entry.total;
    }
  }
  return cash;
}


function haveShares(log: Log[], ticker: string): number {
  let shares = 0;
  for (const entry of log) {
    if (entry.type === 'buy' && entry.ticker === ticker) {
      shares += entry.volume || 0;
    } else if (entry.type === 'sell' && entry.ticker === ticker) {
      shares -= entry.volume || 0;
    }
  }
  return shares;
}

function whatHave(log: Log[]): {ticker: string, shares: number, price: number}[] {
  const map = new Map<string, {ticker: string, shares: number, price: number}>();
  for (const entry of log) {
    if (entry.type === 'buy' && entry.ticker) {
      const current = map.get(entry.ticker) || {ticker: entry.ticker, shares: 0, price: 0};
      current.shares += entry.volume || 0;
      current.price = entry.price || 0;
      map.set(entry.ticker, current);
    } else if (entry.type === 'sell' && entry.ticker) {
      const current = map.get(entry.ticker);
      if (current) {
        current.shares -= entry.volume || 0;
        if (current.shares <= 0) {
          map.delete(entry.ticker);
        } else {
          map.set(entry.ticker, current);
        }
      }
    }
  }
  return Array.from(map.values());
}


function buy(log: Log[], ticker: string, date: string, price: number): Log[] {
  const cash = readCash(log);

  // Don't buy if we already have shares
  if (haveShares(log, ticker) > 0) {
    return log;
  }

  // Can't buy if we can't spend 2000
  if (cash < 2000) {
    return log;
  }

  // Can't buy if we can't afford at least 1 share
  if (price > cash) {
    return log;
  }

  // Buy for 2000 or all cash if less
  const toSpend = Math.min(3000, cash);

  // How many shares we can buy
  const shares = Math.floor(toSpend / price);
  if (shares <= 0) {
    return log;
  }

  // Total spent on shares
  const spent = shares * price;

  // Calc commision 0.0039 or 5zł.
  const commission = Math.max(5, spent * 0.0039);

  // If we can't afford commission, don't buy
  if (spent + commission > cash) {
    return log;
  }

  log = [...log];

  // Add buy log
  log.push({
    type: 'buy',
    date,
    ticker,
    price,
    volume: shares,
    total: spent + commission,
    commission
  });

  return log;
}

function sell(log: Log[], ticker: string, date: string, price: number): Log[] {

  // Don't sell if we don't have shares
  const shares = haveShares(log, ticker);
  if (shares <= 0) {
    return log;
  }

  const total = shares * price;

  // Calc commision 0.0039 or 5zł.
  const commission = Math.max(5, total * 0.0039);

  log = [...log];

  // Add sell log
  log.push({
    type: 'sell',
    date,
    ticker,
    price,
    volume: shares,
    total: total - commission,
    commission
  });

  return log;
}


export function makler(
  bank: Log[],
  month: MonthList,
  options?: {
    profit?: number;
    stopLoss?: number;
    sellOutPosition: number;
    buyToPosition: number;
  }
): Log[] {

  if (!options) {
    options = {
      profit: 0.5,
      stopLoss: 0.4,
      sellOutPosition: 15,
      buyToPosition: 10
    };
  }

  // First sell everything we have that is not in top 20.
  const currentLit = month.list;

  const top20 = from(currentLit).filter(e => e.currentPlace <= options.sellOutPosition).map(e => e.ticker).toArray();
  const have = whatHave(bank);
  for (const h of have) {
    if (!top20.includes(h.ticker)) {
      const candle = candleForDate(h.ticker, Tick.from(month.date));
      if (candle) {
        // console.log(`Selling ${h.ticker} as it is out of top 20 at ${month.date}`);
        bank = sell(bank, h.ticker, month.date, candle.close);
      }
    }
  }

  // Then sell everything that we have 40% profit
  if (options.profit) {
    for (const h of have) {
      const candle = candleForDate(h.ticker, Tick.from(month.date));
      if (candle) {
        if ((candle.close - h.price) / h.price >= options.profit) {
          bank = sell(bank, h.ticker, month.date, candle.close);
        }
      }
    }
  }

  if (options.stopLoss) {
    for (const h of have) {
      const candle = candleForDate(h.ticker, Tick.from(month.date));
      if (candle) {
        if ((candle.close - h.price) / h.price <= -options.stopLoss) {
          bank = sell(bank, h.ticker, month.date, candle.close);
        }
      }
    }
  }

  const top10 = from(currentLit).filter(e => e.currentPlace <= options.buyToPosition).map(e => e.ticker).toArray();

  // Then buy everything in top 20 that we don't have
  const haveNow = whatHave(bank).map(h => h.ticker);
  const toBuy = from(top10).filter(t => !haveNow.includes(t)).toArray();
  for (const t of toBuy) {
    const candle = candleForDate(t, Tick.from(month.date));
    if (candle) {
      bank = buy(bank, t, month.date, candle.close);
    }
  }
  return bank;
}



export function runBackTest(options: {
  profit?: number;
  stopLoss?: number;
  sellOutPosition: number;
  buyToPosition: number;
}) {

  let now: Tick | null = Tick.current();

  let counter = 10;

  let profits = [] as number[];

  for (let i = 0; i < 30; i++) {

    let bank: Log[] = [
      {type: 'cash', date: '20200101', total: 10000},
    ];

    now = now.prevYearEnd();
    if (!now) {
      break;
    }


    const data = buildReport(12 * 2, now);
    // Now go out and simulate buys and sells
    for (let i = data.length - 1; i >= 0; i--) {
      const month = data[i];

      // First sell everything we have that is not in top 20.
      const currentLit = month.list;


      const top20 = from(currentLit).filter(e => e.currentPlace <= options.sellOutPosition).map(e => e.ticker).toArray();
      const have = whatHave(bank);
      for (const h of have) {
        if (!top20.includes(h.ticker)) {
          const candle = candleForDate(h.ticker, Tick.from(month.date));
          if (candle) {
            // console.log(`Selling ${h.ticker} as it is out of top 20 at ${month.date}`);
            bank = sell(bank, h.ticker, month.date, candle.close);
          }
        }
      }

      // Then sell everything that we have 40% profit
      if (options.profit) {
        for (const h of have) {
          const candle = candleForDate(h.ticker, Tick.from(month.date));
          if (candle) {
            if ((candle.close - h.price) / h.price >= options.profit) {
              bank = sell(bank, h.ticker, month.date, candle.close);
            }
          }
        }
      }

      if (options.stopLoss) {
        for (const h of have) {
          const candle = candleForDate(h.ticker, Tick.from(month.date));
          if (candle) {
            if ((candle.close - h.price) / h.price <= -options.stopLoss) {
              bank = sell(bank, h.ticker, month.date, candle.close);
            }
          }
        }
      }

      const top10 = from(currentLit).filter(e => e.currentPlace <= options.buyToPosition).map(e => e.ticker).toArray();

      // Then buy everything in top 20 that we don't have
      const haveNow = whatHave(bank).map(h => h.ticker);
      const toBuy = from(top10).filter(t => !haveNow.includes(t)).toArray();
      for (const t of toBuy) {
        const candle = candleForDate(t, Tick.from(month.date));
        if (candle) {
          bank = buy(bank, t, month.date, candle.close);
        }
      }
    }

    // Podsumuj co mamy na ten moment
    const finalCash = readCash(bank);
    const finalHave = whatHave(bank);
    const finalValue = finalHave.reduce((sum, h) => {
      const candle = candleForDate(h.ticker, Tick.current());
      if (candle) {
        return sum + h.shares * candle.close;
      }
      return sum;
    }, 0);

    console.log(`--- Report as of ${now} ---`);

    console.log(`Final cash: ${finalCash.toFixed(2)}zł`);
    console.log(`Final shares value: ${finalValue.toFixed(2)}zł`);
    console.log(`Final total value: ${(finalCash + finalValue).toFixed(2)}zł`);
    console.log(`Final profit: ${(finalCash + finalValue - 10000).toFixed(2)}zł`);
    console.log(`Final profit %: ${((finalCash + finalValue - 10000) / 10000 * 100).toFixed(2)}%`);

    profits.push(finalCash + finalValue - 10000);

  }


  return {
    avg: from(profits).sum() / profits.length,
    maxProfit: Math.max(...profits),
    minProfit: Math.min(...profits)
  };
}


// runBackTest({
//   profit: 0.5,
//   stopLoss: 0.4,
//   sellOutPosition: 15,
//   buyToPosition: 10
// });

// if (isMainThread) {
//   // main().catch(err => {
//   //   console.error(err);
//   //   process.exit(1);
//   // });


//   buildReport(12, Tick.current()).forEach(month => {
//     console.log(`--- Report for ${month.date} ---`);
//     console.table(from(month.list).take(20).map(e => ({
//       Ticker: e.ticker,
//       Place: e.currentPlace,
//       Previous: e.previousPlace,
//       AvgPlace: e.avgPlace.toFixed(2),
//       DaysInTop20: e.daysInTop20,
//       Points: e.points,
//       Volume: (e.market / 1000).toFixed(0) + 'k',
//       Close: e.close.toFixed(2) + 'zł',
//       'Z1%': e.z1.toFixed(2) + '%',
//       'Z3%': e.z3.toFixed(2) + '%',
//       'Z6%': e.z6.toFixed(2) + '%',
//       'Z12%': e.z12.toFixed(2) + '%',
//       'Z24%': e.z24.toFixed(2) + '%',
//       'Z36%': e.z36.toFixed(2) + '%',
//       Distance: (e.distance * 100).toFixed(2) + '%',
//     })).toArray());
//   });

//   // runBackTest({
//   //   profit: 0.5,
//   //   stopLoss: 0.4,
//   //   sellOutPosition: 15,
//   //   buyToPosition: 10
//   // });

// } else {
//   const result = runBackTest(workerData);
//   if (parentPort) {
//     parentPort.postMessage(result);
//   }
// }


// async function main() {

//   const proms: Promise<any>[] = [];

//   const PROFITS = [null, 0.1, 0.2, 0.4, 0.5, 0.6, 0.7, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.0, 2.5, 3.0];
//   const STOP_LOSSES = [null, 0.1, 0.2, 0.3, 0.4, 0.5];
//   const SELL_POSITIONS = [5, 8, 10, 12, 15, 18, 20];
//   const BUY_POSITIONS = [5, 8, 10, 12, 15, 20];

//   const avgs = [] as {profit: number|null, sellOutPosition: number, buyToPosition: number, avg: number, maxProfit: number, minProfit: number, stopLoss: number | null}[];

//   for (const stopLoss of STOP_LOSSES) {
//     for (const profit of PROFITS) {
//       for (const sellOutPosition of SELL_POSITIONS) {
//         for (const buyToPosition of BUY_POSITIONS) {
//           if (buyToPosition >= sellOutPosition) {
//             continue;
//           }

//           const worker = new Worker(new URL(import.meta.url), ({
//             workerData: {
//               profit,
//               stopLoss,
//               sellOutPosition,
//               buyToPosition
//             },
//             type: 'module'
//           } as any));
//           const prom = new Promise<{avg: number, maxProfit: number, minProfit: number}>((resolve, reject) => {
//             worker.on('message', (msg) => {
//               resolve(msg);
//             });
//             worker.on('error', (err) => {
//               reject(err);
//             });
//             worker.on('exit', (code) => {
//               if (code !== 0) {
//                 reject(new Error(`Worker stopped with exit code ${code}`));
//               }
//             });
//           }).then((result: {avg: number, maxProfit: number, minProfit: number}) => {
//             console.log(`Profit: ${profit}, Sell out position: ${sellOutPosition}, Buy to position: ${buyToPosition} => Average profit: ${result.avg.toFixed(2)}zł, Max: ${result.maxProfit.toFixed(2)}zł, Min: ${result.minProfit.toFixed(2)}zł`);
//             avgs.push({profit, sellOutPosition, buyToPosition, avg: result.avg, maxProfit: result.maxProfit, minProfit: result.minProfit, stopLoss: stopLoss});
//           });

//           proms.push(prom);

//           if (proms.length >= 12) {
//             await Promise.allSettled(proms);
//             proms.length = 0; 
//           }
//         }
//       }
//     }

//   }
//   console.log('--- Summary ---');


//   for (const a of from(avgs).orderByDesc(a => a.avg).take(10).toArray()) {
//     console.log(`Profit: ${a.profit}, Sell out position: ${a.sellOutPosition}, Buy to position: ${a.buyToPosition}, Stop Loss: ${a.stopLoss} => Average profit: ${a.avg.toFixed(2)}zł, Max: ${a.maxProfit.toFixed(2)}zł, Min: ${a.minProfit.toFixed(2)}zł`);
//   }

// }