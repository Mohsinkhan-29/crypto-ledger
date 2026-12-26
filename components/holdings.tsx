'use client';
import { useApp } from './app';
import { Table, money, price, qty, tone } from './ui';

export function HoldingsTable({ limit }: { limit?: number }) {
  const { data } = useApp();
  return (
    <Table
      empty={data.mode === 'empty' ? 'Waiting for the first sync.' : 'No assets in this account.'}
      head={['Asset', 'Quantity', 'Price', 'Value', 'Avg. buy price', 'Unrealized P&L', 'Allocation']}
      rows={data.holdings.slice(0, limit).map((h) => [
        { v: <span title={NAMES[h.asset]}>{NAMES[h.asset] ?? h.asset} <span className="text-muted">{h.asset}</span></span> },
        { v: qty(h.qty) },
        { v: price(h.price) },
        { v: h.priced ? money(h.value) : 'No USD price' },
        { v: price(h.avgPrice) },
        { v: money(h.unrealized, true), c: tone(h.unrealized) },
        { v: `${h.allocation.toFixed(1)}%` },
      ])}
    />
  );
}

// Binance's trading API returns symbols only; names for the common coins.
const NAMES: Record<string, string> = {
  BTC: 'Bitcoin', ETH: 'Ethereum', BNB: 'BNB', SOL: 'Solana', XRP: 'XRP', ADA: 'Cardano', DOGE: 'Dogecoin', TRX: 'TRON',
  LINK: 'Chainlink', AVAX: 'Avalanche', DOT: 'Polkadot', LTC: 'Litecoin', BCH: 'Bitcoin Cash', SHIB: 'Shiba Inu',
  TON: 'Toncoin', NEAR: 'NEAR Protocol', UNI: 'Uniswap', ATOM: 'Cosmos', XLM: 'Stellar', PEPE: 'Pepe', SUI: 'Sui',
  APT: 'Aptos', ARB: 'Arbitrum', OP: 'Optimism', FIL: 'Filecoin', USDT: 'Tether', USDC: 'USD Coin', FDUSD: 'First Digital USD',
};
