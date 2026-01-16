import dotenv from 'dotenv';
import { Connection, PublicKey } from '@solana/web3.js';
import { WalletMonitor, SwapEventHandler } from '../services/WalletMonitor.js';
import { SwapEvent } from '../types/index.js';
import { logger } from '../utils/logger.js';

dotenv.config();

/**
 * Test monitoring all token transactions
 * 
 * Usage: npm run test:monitor-all
 * 
 * Environment variables:
 *   - HELIUS_RPC_URL (required) - RPC URL for transaction fetching
 *   - HELIUS_WS_URL (required) - WebSocket URL (e.g., wss://mainnet.helius-rpc.com/?api-key=YOUR_KEY)
 *   - TEST_TARGET_WALLET (required) - Wallet address(es) to monitor (comma-separated for multiple)
 *   - TEST_MONITOR_DURATION - Duration in seconds (default: 60, use 0 for indefinite)
 */

async function testAllTokenMonitoring(): Promise<void> {
  const heliusRpcUrl = process.env.HELIUS_RPC_URL;
  const heliusWsUrl = process.env.HELIUS_WS_URL;
  const testTargetWallet = process.env.TEST_TARGET_WALLET;
  const monitorDuration = parseInt(process.env.TEST_MONITOR_DURATION || '60', 10);

  if (!heliusRpcUrl || !heliusWsUrl || !testTargetWallet) {
    throw new Error('HELIUS_RPC_URL, HELIUS_WS_URL, and TEST_TARGET_WALLET are required');
  }

  // Handle comma-separated wallet addresses
  const walletAddresses = testTargetWallet
    .split(',')
    .map(addr => addr.trim())
    .filter(addr => addr.length > 0);

  if (walletAddresses.length === 0) {
    throw new Error('No valid wallet addresses found in TEST_TARGET_WALLET');
  }

  const targetWalletPublicKeys: PublicKey[] = [];
  for (const walletAddress of walletAddresses) {
  try {
      targetWalletPublicKeys.push(new PublicKey(walletAddress));
  } catch (error) {
      throw new Error(`Invalid wallet address: ${walletAddress}`);
    }
  }

  const connection = new Connection(heliusRpcUrl, 'confirmed');

  logger.info('='.repeat(60));
  logger.info('All Token Monitoring Test');
  logger.info('='.repeat(60));
  logger.info(`Target Wallets (${walletAddresses.length}): ${walletAddresses.map(w => w.substring(0, 8) + '...').join(', ')}`);
  logger.info(`Monitor Duration: ${monitorDuration === 0 ? 'indefinite' : `${monitorDuration} seconds`}`);
  logger.info(`RPC URL: ${heliusRpcUrl.replace(/api-key=[^&]+/, 'api-key=***')}`);
  logger.info(`WebSocket URL: ${heliusWsUrl.replace(/api-key=[^&]+/, 'api-key=***')}`);
  logger.info('='.repeat(60));

  let transactionCount = 0;
  const detectedTransactions: SwapEvent[] = [];

  const swapEventHandler: SwapEventHandler = async (swapEvent: SwapEvent) => {
    transactionCount++;
    detectedTransactions.push(swapEvent);

    logger.info('\n' + '='.repeat(60));
    logger.info(`🔔 Token Transaction Detected!`);
    logger.info('='.repeat(60));
    logger.info(`Wallet: ${swapEvent.wallet}`);
    logger.info(`Type: ${swapEvent.direction.toUpperCase()}`);
    logger.info(`Token Mint: ${swapEvent.tokenMint}`);
    logger.info(`Token Amount: ${swapEvent.amount}`);
    logger.info(`SOL Amount: ${swapEvent.solAmount} SOL`);
    logger.info(`Signature: ${swapEvent.signature}`);
    logger.info(`View: https://solscan.io/tx/${swapEvent.signature}`);
    logger.info(`Timestamp: ${new Date(swapEvent.timestamp).toISOString()}`);
    logger.info('='.repeat(60) + '\n');

  };

  const monitor = new WalletMonitor(connection, walletAddresses, swapEventHandler, heliusWsUrl);

  let isShuttingDown = false;
  const shutdown = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    logger.info('\n🛑 Shutting down monitor...');
    monitor.stop();

    logger.info('\n' + '='.repeat(60));
    logger.info('Test Summary');
    logger.info('='.repeat(60));
    logger.info(`Total transactions detected: ${transactionCount}`);

    if (detectedTransactions.length > 0) {
      logger.info('\nDetected Transactions:');
      detectedTransactions.forEach((tx, index) => {
        logger.info(`\n  ${index + 1}. ${tx.direction.toUpperCase()} - ${tx.solAmount} SOL`);
        logger.info(`     Wallet: ${tx.wallet.substring(0, 8)}...`);
          logger.info(`     Token: ${tx.tokenMint.substring(0, 8)}...`);
        logger.info(`     Token Amount: ${tx.amount}`);
        logger.info(`     Signature: ${tx.signature.substring(0, 16)}...`);
      });
    } else {
      logger.info('\nNo token transactions detected during monitoring period.');
    }

    logger.info('='.repeat(60));
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  try {
    logger.info('\n🚀 Starting all-token monitoring...');
    await monitor.start();
    logger.info('✅ Monitoring started successfully!');
    logger.info(`⏳ Monitoring for ${monitorDuration === 0 ? 'indefinitely' : `${monitorDuration} seconds`} (or until interrupted)...\n`);
  } catch (error: any) {
    logger.error('❌ Failed to start monitoring:', error);
    process.exit(1);
  }

  if (monitorDuration > 0) {
    setTimeout(() => {
      if (!isShuttingDown) {
        logger.info(`\n⏰ Monitor duration (${monitorDuration}s) reached. Stopping...`);
        shutdown();
      }
    }, monitorDuration * 1000);
  } else if (monitorDuration === 0) {
    logger.info('⏳ Monitoring indefinitely (press Ctrl+C to stop)...\n');
  }
}

testAllTokenMonitoring().catch((error) => {
  logger.error('❌ Test failed:', error);
  process.exit(1);
});
