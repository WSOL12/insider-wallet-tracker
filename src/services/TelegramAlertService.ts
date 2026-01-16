import { logger } from '../utils/logger.js';

export interface TelegramConfig {
  botToken: string;
  chatId: string;
}

export class TelegramAlertService {
  private botToken: string;
  private chatId: string;
  private enabled: boolean;
  private apiUrl: string;

  constructor(config: TelegramConfig | null) {
    if (config && config.botToken && config.chatId) {
      this.botToken = config.botToken.trim();
      this.chatId = config.chatId.trim();
      this.enabled = true;
      this.apiUrl = `https://api.telegram.org/bot${this.botToken}`;
      
      // Validate chat ID format (should be numeric or numeric string)
      const chatIdNum = Number(this.chatId);
      const isValidChatId = !isNaN(chatIdNum) && isFinite(chatIdNum);
      
      if (!isValidChatId) {
        logger.warn(`⚠️  Warning: Chat ID "${this.chatId}" may be invalid. Chat IDs should be numeric (e.g., "123456789" or "-123456789" for groups)`);
      }
      
      logger.info(`✅ Telegram alerts enabled (chat ID: ${this.chatId.substring(0, 3)}...${this.chatId.substring(this.chatId.length - 3)})`);
    } else {
      this.enabled = false;
      this.botToken = '';
      this.chatId = '';
      this.apiUrl = '';
      logger.info('⚠️  Telegram alerts disabled (TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not set)');
    }
  }

  async sendAlert(message: string): Promise<boolean> {
    if (!this.enabled) {
      return false;
    }

    try {
      const requestBody = {
        chat_id: this.chatId,
        text: message,
        parse_mode: 'HTML',
      };
      
      const response = await fetch(`${this.apiUrl}/sendMessage`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
      });

      if (!response.ok) {
        const errorText = await response.text();
        let errorData: any;
        try {
          errorData = JSON.parse(errorText);
        } catch {
          errorData = { raw: errorText };
        }
        
        // Provide helpful error messages
        if (errorData.error_code === 400 && errorData.description?.includes('chat not found')) {
          logger.error(`❌ Telegram alert failed: Chat not found. Common causes:`);
          logger.error(`   1. Chat ID is incorrect: ${this.chatId}`);
          logger.error(`   2. You haven't started the bot (send /start to your bot)`);
          logger.error(`   3. For groups: Make sure the bot is added to the group and has permission to send messages`);
          logger.error(`   4. Chat ID format: Should be a number (e.g., "123456789") or negative number for groups (e.g., "-123456789")`);
        } else {
          logger.error(`Telegram alert failed: ${response.status} ${errorText}`);
        }
        return false;
      }

      logger.debug('✅ Telegram alert sent successfully');
      return true;
    } catch (error: any) {
      logger.error(`Error sending Telegram alert: ${error.message}`);
      return false;
    }
  }
  
  /**
   * Test if the Telegram bot can send messages to the configured chat
   * Call this after initialization to verify the setup
   */
  async testConnection(): Promise<boolean> {
    if (!this.enabled) {
      logger.warn('⚠️  Telegram alerts are disabled, cannot test connection');
      return false;
    }

    const timestamp = new Date().toLocaleString();
    const testMessage = `✅ <b>Telegram Bot Connected!</b>\n\n` +
      `🤖 <b>Status:</b> Active and ready\n` +
      `📱 <b>Chat ID:</b> <code>${this.chatId}</code>\n` +
      `📅 <b>Time:</b> ${timestamp}\n\n` +
      `🔔 <b>You will receive alerts for:</b>\n` +
      `   • Swap events detected (buy/sell)\n` +
      `   • WebSocket disconnections\n` +
      `   • WebSocket reconnection attempts\n` +
      `   • WebSocket reconnected\n\n` +
      `⚠️ <b>Important:</b> Keep this bot running to receive real-time alerts!`;

    logger.info('Testing Telegram connection...');
    const success = await this.sendAlert(testMessage);
    
    if (success) {
      logger.info('✅ Telegram connection test successful!');
    } else {
      logger.error('❌ Telegram connection test failed. Check your TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID');
    }
    
    return success;
  }

  async sendWebSocketDisconnectAlert(reason: string, code?: number): Promise<void> {
    const timestamp = new Date().toLocaleString();
    
    let message = `🚨 <b>WebSocket Disconnected!</b>\n\n`;
    message += `⚠️ <b>Warning:</b> Helius WebSocket connection lost!\n\n`;
    message += `🔌 <b>Disconnect Code:</b> ${code ?? 'N/A'}\n`;
    message += `📝 <b>Reason:</b> ${reason || 'Unknown'}\n`;
    message += `📅 <b>Time:</b> ${timestamp}\n\n`;
    message += `🔄 <b>Status:</b> Bot will attempt to reconnect automatically`;

    await this.sendAlert(message);
  }

  async sendWebSocketReconnectAlert(attempt: number, maxAttempts: number): Promise<void> {
    const timestamp = new Date().toLocaleString();
    
    let message = `🔄 <b>WebSocket Reconnection Attempt</b>\n\n`;
    message += `🔢 <b>Attempt:</b> ${attempt}/${maxAttempts}\n`;
    message += `⏱️ <b>Retry Delay:</b> 1 second\n`;
    message += `📅 <b>Time:</b> ${timestamp}\n\n`;
    message += `🔄 Bot is attempting to restore WebSocket connection...`;

    await this.sendAlert(message);
  }

  async sendWebSocketReconnectedAlert(): Promise<void> {
    const timestamp = new Date().toLocaleString();
    
    let message = `✅ <b>WebSocket Reconnected!</b>\n\n`;
    message += `🎉 <b>Status:</b> Connection restored successfully\n`;
    message += `📡 <b>Service:</b> Helius WebSocket\n`;
    message += `📅 <b>Time:</b> ${timestamp}\n\n`;
    message += `✅ Monitoring is now active again. All alerts will continue to work normally.`;

    await this.sendAlert(message);
  }

  /**
   * Send alert for swap event detected (non-blocking)
   */
  sendSwapEventAlert(swapEvent: { wallet: string; tokenMint: string; direction: 'buy' | 'sell'; solAmount: number; amount: number; signature: string; timestamp: number }): void {
    if (!this.enabled) {
      return;
    }

    const timestamp = new Date(swapEvent.timestamp).toLocaleString();
    const directionEmoji = swapEvent.direction === 'buy' ? '🟢' : '🔴';
    const directionText = swapEvent.direction.toUpperCase();
    
    let message = `${directionEmoji} <b>Swap ${directionText} Detected</b>\n\n`;
    message += `👛 <b>Wallet:</b>\n<code>${swapEvent.wallet}</code>\n`;
    message += `🪙 <b>Token:</b>\n<code>${swapEvent.tokenMint}</code>\n`;
    message += `📊 <b>Direction:</b> ${directionText}\n`;
    message += `💰 <b>SOL Amount:</b> ${swapEvent.solAmount.toFixed(6)} SOL\n`;
    message += `🪙 <b>Token Amount:</b> ${swapEvent.amount.toFixed(2)}\n`;
    message += `🔗 <a href="https://solscan.io/tx/${swapEvent.signature}">View Transaction</a>\n`;
    message += `\n📅 ${timestamp}`;

    // Fire and forget - don't block event processing, but log errors
    this.sendAlert(message).then((success) => {
      if (success) {
        logger.info(`📱 Telegram alert sent for ${swapEvent.direction} swap: ${swapEvent.tokenMint.substring(0, 8)}...`);
      }
    }).catch((error) => {
      logger.error(`❌ Failed to send Telegram swap alert: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /**
   * Send alert for first buy on a token (non-blocking)
   */
  sendFirstBuyAlert(swapEvent: { wallet: string; tokenMint: string; direction: 'buy' | 'sell'; solAmount: number; amount: number; signature: string; timestamp: number }): void {
    if (!this.enabled) {
      return;
    }

    const timestamp = new Date(swapEvent.timestamp).toLocaleString();
    
    let message = `🎯 <b>FIRST BUY DETECTED!</b>\n\n`;
    message += `👛 <b>Wallet:</b>\n<code>${swapEvent.wallet}</code>\n`;
    message += `🪙 <b>Token:</b>\n<code>${swapEvent.tokenMint}</code>\n`;
    message += `💰 <b>SOL Amount:</b> ${swapEvent.solAmount.toFixed(6)} SOL\n`;
    message += `🪙 <b>Token Amount:</b> ${swapEvent.amount.toFixed(2)}\n`;
    message += `🔗 <a href="https://solscan.io/tx/${swapEvent.signature}">View Transaction</a>\n`;
    message += `\n📅 ${timestamp}`;

    // Fire and forget - don't block event processing, but log errors
    this.sendAlert(message).then((success) => {
      if (success) {
        logger.info(`📱 Telegram alert sent for FIRST BUY: ${swapEvent.tokenMint.substring(0, 8)}...`);
      }
    }).catch((error) => {
      logger.error(`❌ Failed to send Telegram first buy alert: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /**
   * Send alert for first sell on a token (non-blocking)
   */
  sendFirstSellAlert(swapEvent: { wallet: string; tokenMint: string; direction: 'buy' | 'sell'; solAmount: number; amount: number; signature: string; timestamp: number }): void {
    if (!this.enabled) {
      return;
    }

    const timestamp = new Date(swapEvent.timestamp).toLocaleString();
    
    let message = `🔴 <b>FIRST SELL DETECTED!</b>\n\n`;
    message += `👛 <b>Wallet:</b>\n<code>${swapEvent.wallet}</code>\n`;
    message += `🪙 <b>Token:</b>\n<code>${swapEvent.tokenMint}</code>\n`;
    message += `💰 <b>SOL Amount:</b> ${swapEvent.solAmount.toFixed(6)} SOL\n`;
    message += `🪙 <b>Token Amount:</b> ${swapEvent.amount.toFixed(2)}\n`;
    message += `🔗 <a href="https://solscan.io/tx/${swapEvent.signature}">View Transaction</a>\n`;
    message += `\n📅 ${timestamp}`;

    // Fire and forget - don't block event processing, but log errors
    this.sendAlert(message).then((success) => {
      if (success) {
        logger.info(`📱 Telegram alert sent for FIRST SELL: ${swapEvent.tokenMint.substring(0, 8)}...`);
      }
    }).catch((error) => {
      logger.error(`❌ Failed to send Telegram first sell alert: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /**
   * Send alert for DB vs on-chain balance mismatch (non-blocking)
   */
  sendDbMismatchAlert(
    event: 'buy' | 'sell',
    tokenMint: string,
    dbBalance: number,
    onChainBalance: number,
    difference: number,
    signature?: string,
    poolAddress?: string,
    poolType?: string
  ): void {
    const timestamp = new Date().toLocaleString();
    const eventEmoji = event === 'buy' ? '🛒' : '💸';
    const dbBalanceUI = dbBalance / Math.pow(10, 9);
    const onChainBalanceUI = onChainBalance / Math.pow(10, 9);
    const differenceUI = difference / Math.pow(10, 9);
    
    let message = `⚠️ <b>Balance Mismatch Detected</b>\n\n`;
    message += `${eventEmoji} <b>Event:</b> ${event.toUpperCase()}\n`;
    message += `🪙 <b>Token Mint:</b>\n<code>${tokenMint}</code>\n\n`;
    message += `📊 <b>DB Balance:</b> ${dbBalanceUI.toFixed(6)} tokens\n`;
    message += `⛓️ <b>On-Chain Balance:</b> ${onChainBalanceUI.toFixed(6)} tokens\n`;
    message += `📉 <b>Difference:</b> ${differenceUI > 0 ? '+' : ''}${differenceUI.toFixed(6)} tokens\n`;
    
    if (poolAddress) {
      message += `\n🏊 <b>Pool Address:</b>\n<code>${poolAddress}</code>\n`;
    }
    
    if (poolType) {
      message += `📋 <b>Pool Type:</b> ${poolType}\n`;
    }
    
    if (signature) {
      message += `\n🔗 <a href="https://solscan.io/tx/${signature}">View Transaction</a>\n`;
    }
    
    message += `\n📅 ${timestamp}`;

    // Fire and forget - don't block execution
    this.sendAlert(message).catch(() => {});
  }

  /**
   * Send alert for missing metadata but swap succeeded (non-blocking)
   */
  sendMetadataMissingAlert(
    event: 'buy' | 'sell',
    tokenMint: string,
    signature: string,
    fallbackUsed: 'rpc' | 'swap_output',
    poolAddress?: string,
    poolType?: string
  ): void {
    const timestamp = new Date().toLocaleString();
    const eventEmoji = event === 'buy' ? '🛒' : '💸';
    const fallbackEmoji = fallbackUsed === 'rpc' ? '🌐' : '📤';
    
    let message = `⚠️ <b>Metadata Missing - Fallback Used</b>\n\n`;
    message += `${eventEmoji} <b>Event:</b> ${event.toUpperCase()}\n`;
    message += `🪙 <b>Token Mint:</b>\n<code>${tokenMint}</code>\n`;
    message += `${fallbackEmoji} <b>Fallback Method:</b> ${fallbackUsed === 'rpc' ? 'RPC getAccount()' : 'Swap Output'}\n`;
    message += `✅ <b>Status:</b> Swap succeeded using fallback\n`;
    
    if (poolAddress) {
      message += `\n🏊 <b>Pool Address:</b>\n<code>${poolAddress}</code>\n`;
    }
    
    if (poolType) {
      message += `📋 <b>Pool Type:</b> ${poolType}\n`;
    }
    
    message += `\n🔗 <a href="https://solscan.io/tx/${signature}">View Transaction</a>\n`;
    message += `\n📅 ${timestamp}`;

    // Fire and forget - don't block execution
    this.sendAlert(message).catch(() => {});
  }

  isEnabled(): boolean {
    return this.enabled;
  }
}

