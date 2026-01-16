export interface SwapEvent {
  wallet: string;
  tokenMint: string;
  amount: number;
  direction: 'buy' | 'sell';
  signature: string;
  timestamp: number;
  solAmount: number;
}

