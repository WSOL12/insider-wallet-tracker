import dotenv from 'dotenv';
import { Config } from './types.js';

dotenv.config();

function validateConfig(): Config {
  const heliusRpcUrl = process.env.HELIUS_RPC_URL;
  if (!heliusRpcUrl) {
    throw new Error('HELIUS_RPC_URL is required in .env file');
  }

  const targetWalletsStr = process.env.TARGET_WALLETS;
  if (!targetWalletsStr) {
    throw new Error('TARGET_WALLETS is required in .env file');
  }

  const targetWallets = targetWalletsStr
    .split(',')
    .map((addr) => addr.trim())
    .filter((addr) => addr.length > 0);

  if (targetWallets.length === 0) {
    throw new Error('At least one TARGET_WALLET is required');
  }

  // Parse minimum alert amount (optional, defaults to 0 if not set)
  const minAlertAmountStr = process.env.MIN_ALERT_AMOUNT_SOL;
  let minAlertAmountSol = 0;
  if (minAlertAmountStr) {
    const parsed = parseFloat(minAlertAmountStr);
    if (isNaN(parsed) || parsed < 0) {
      throw new Error('MIN_ALERT_AMOUNT_SOL must be a valid non-negative number');
    }
    minAlertAmountSol = parsed;
  }

  // Bitquery API key (optional - for fetching historical trade data)
  const bitqueryApiKey = process.env.BITQUERY_API_KEY;

  return {
    heliusRpcUrl,
    targetWallets,
    minAlertAmountSol,
    bitqueryApiKey,
  };
}

export const config = validateConfig();

