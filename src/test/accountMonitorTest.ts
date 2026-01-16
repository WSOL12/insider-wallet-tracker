import dotenv from 'dotenv';
import { Connection, PublicKey } from '@solana/web3.js';
import { WalletMonitor, SwapEventHandler } from '../services/WalletMonitor.js';
import { SwapEvent } from '../types/index.js';
import { logger } from '../utils/logger.js';

dotenv.config();

/**
 * Test account monitoring functionality
 * 
 * Usage:
 *   npm run test:monitor
 * 
 * Environment variables:
 *   - HELIUS_RPC_URL (required) - Must include api-key parameter
 *   - TEST_TARGET_WALLET (required) - Wallet address to monitor
 *   - TEST_MONITOR_DURATION - Duration to monitor in seconds (default: 60)
 */

async function testAccountMonitoring(): Promise<void> {
  const heliusRpcUrl = process.env.HELIUS_RPC_URL;
  const testTargetWallet = process.env.TEST_TARGET_WALLET;
  const monitorDuration = parseInt(process.env.TEST_MONITOR_DURATION || '60', 10);

  if (!heliusRpcUrl || !testTargetWallet) {
    throw new Error('HELIUS_RPC_URL and TEST_TARGET_WALLET are required');
  }

  // Validate Helius RPC URL has API key
  const apiKeyMatch = heliusRpcUrl.match(/[?&]api-key=([^&]+)/);
  if (!apiKeyMatch) {
    throw new Error('HELIUS_RPC_URL must include api-key parameter (e.g., ?api-key=YOUR_KEY)');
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

  const heliusWsUrl = process.env.HELIUS_WS_URL;
  if (!heliusWsUrl) {
    throw new Error('HELIUS_WS_URL is required');
  }

  logger.info('='.repeat(60));
  logger.info('Account Monitoring Test');
  logger.info('='.repeat(60));
  logger.info(`Target Wallets (${walletAddresses.length}): ${walletAddresses.map(w => w.substring(0, 8) + '...').join(', ')}`);
  logger.info(`Monitor Duration: ${monitorDuration} seconds`);
  logger.info(`RPC URL: ${heliusRpcUrl.replace(apiKeyMatch[1], '***')}`);
  logger.info(`WebSocket URL: ${heliusWsUrl.replace(/api-key=[^&]+/, 'api-key=***')}`);
  logger.info('='.repeat(60));

  // Track detected swaps
  let swapCount = 0;
  const detectedSwaps: SwapEvent[] = [];

  // Create swap event handler
  const swapEventHandler: SwapEventHandler = async (swapEvent: SwapEvent) => {
    swapCount++;
    detectedSwaps.push(swapEvent);

    logger.info('\n' + '='.repeat(60));
    logger.info(`🚀 Swap Event #${swapCount} Detected!`);
    logger.info('='.repeat(60));
    logger.info(`Wallet: ${swapEvent.wallet}`);
    logger.info(`Token Mint: ${swapEvent.tokenMint}`);
    logger.info(`Direction: ${swapEvent.direction.toUpperCase()}`);
    logger.info(`SOL Amount: ${swapEvent.solAmount} SOL`);
    logger.info(`Signature: ${swapEvent.signature}`);
    logger.info(`Timestamp: ${new Date(swapEvent.timestamp).toISOString()}`);
    logger.info(`View Transaction: https://solscan.io/tx/${swapEvent.signature}`);
    logger.info('='.repeat(60) + '\n');

  };

  // Create wallet monitor
  const monitor = new WalletMonitor(connection, walletAddresses, swapEventHandler, heliusWsUrl);

  // Set up graceful shutdown
  let isShuttingDown = false;
  const shutdown = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    logger.info('\n🛑 Shutting down monitor...');
    monitor.stop();
    
    logger.info('\n' + '='.repeat(60));
    logger.info('Test Summary');
    logger.info('='.repeat(60));
    logger.info(`Total swaps detected: ${swapCount}`);
    
    if (detectedSwaps.length > 0) {
      logger.info('\nDetected Swaps:');
      detectedSwaps.forEach((swap, index) => {
        logger.info(`\n  ${index + 1}. ${swap.direction.toUpperCase()} - ${swap.solAmount} SOL`);
        logger.info(`     Token: ${swap.tokenMint.substring(0, 8)}...`);
        logger.info(`     Signature: ${swap.signature.substring(0, 16)}...`);
      });
    } else {
      logger.info('\nNo swaps detected during monitoring period.');
      logger.info('This could mean:');
      logger.info('  - The wallet has not executed any pump.fun swaps');
      logger.info('  - The wallet address is incorrect');
      logger.info('  - Network connectivity issues');
    }
    
    logger.info('='.repeat(60));
    
    process.exit(0);
  };

  // Handle process signals
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // Start monitoring
  try {
    logger.info('\n🚀 Starting wallet monitoring...');
    await monitor.start();
    logger.info('✅ Monitoring started successfully!');
    logger.info(`⏳ Monitoring for ${monitorDuration} seconds (or until interrupted)...\n`);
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
  }
}

// Run test
testAccountMonitoring().catch((error) => {
  logger.error('❌ Test failed:', error);
  process.exit(1);
});


