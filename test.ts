import {candles, readAllDates, readAllTickers} from './report.ts';
import fs from 'fs';
import path from 'path';


const DATA_DIR = path.join(process.cwd(), 'dane');

const tickers = readAllTickers();

const allDays = readAllDates();


let withError = 0;

// Find out holes in data for each ticker
for (const ticker of tickers) {
  const data = candles(ticker);
  fs.writeFileSync(path.join(DATA_DIR, `${ticker}.json`), JSON.stringify(toTabular(data)) );
}


function toTabular(data: any[]) {
  // Converts data to tabuler format like: { Col1: [v1, v2, ...], Col2: [v1, v2, ...]}
  const result: Record<string, any[]> = {};
  for (const row of data) {
    for (const key of Object.keys(row)) {
      if (!result[key]) {
        result[key] = [];
      }
      result[key].push(row[key]);
    }
  }
  delete result.ticker;
  return result;
}