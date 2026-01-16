import { Connection } from '@solana/web3.js';
import { config } from './config/config.js';
import { WalletMonitor, SwapEventHandler } from './services/WalletMonitor.js';
import { SwapEvent } from './types/index.js';
import { logger } from './utils/logger.js';

class WalletTracker {
  private connection: Connection;
  private walletMonitor: WalletMonitor;
  private isRunning: boolean = false;

  constructor() {
    // Initialize connection
    this.connection = new Connection(config.heliusRpcUrl, 'confirmed');
    logger.info(`Connected to RPC: ${config.heliusRpcUrl}`);

    // Initialize wallet monitor with swap event handler
    const swapEventHandler: SwapEventHandler = async (swapEvent: SwapEvent) => {
      await this.handleSwapEvent(swapEvent);
    };

    this.walletMonitor = new WalletMonitor(
      this.connection,
      config.targetWallets,
      swapEventHandler
    );
  }

  /**
   * Handle swap event from monitored wallet
   */
  private async handleSwapEvent(swapEvent: SwapEvent): Promise<void> {
    try {
      logger.info(
        `\n=== New Swap Event Detected ===\n` +
        `Wallet: ${swapEvent.wallet}\n` +
        `Token: ${swapEvent.tokenMint}\n` +
        `Direction: ${swapEvent.direction}\n` +
        `Amount: ${swapEvent.solAmount} SOL\n` +
        `Token Amount: ${swapEvent.amount}\n` +
        `Signature: ${swapEvent.signature}\n` +
        `Timestamp: ${new Date(swapEvent.timestamp).toISOString()}\n` +
        `==============================\n`
      );
    } catch (error) {
      logger.error('Error handling swap event:', error);
    }
  }

  /**
   * Start the tracker
   */
  async start(): Promise<void> {
    if (this.isRunning) {
      logger.warn('Tracker is already running');
      return;
    }

    logger.info('🚀 Starting Solana Wallet Tracker...');
    logger.info(`📊 Monitoring ${config.targetWallets.length} wallet(s)`);

    this.isRunning = true;

    // Start wallet monitoring
    await this.walletMonitor.start();

    logger.info('✅ Tracker is now running and monitoring wallets...');
    logger.info('Press Ctrl+C to stop the tracker');

    // Handle graceful shutdown
    process.on('SIGINT', () => {
      logger.info('\n🛑 Shutting down tracker...');
      this.stop();
      process.exit(0);
    });

    process.on('SIGTERM', () => {
      logger.info('\n🛑 Shutting down tracker...');
      this.stop();
      process.exit(0);
    });
  }

  /**
   * Stop the tracker
   */
  stop(): void {
    if (!this.isRunning) {
      return;
    }

    this.isRunning = false;
    this.walletMonitor.stop();
    logger.info('✅ Tracker stopped');
  }
}

// Main entry point
async function main() {
  try {
    const tracker = new WalletTracker();
    await tracker.start();
  } catch (error) {
    logger.error('Fatal error starting tracker:', error);
    process.exit(1);
  }
}

// Run the tracker
main().catch((error) => {
  logger.error('Unhandled error:', error);
  process.exit(1);
});

