import { Connection, PublicKey, ParsedTransactionWithMeta } from '@solana/web3.js';
import WebSocket from 'ws';
import { SwapEvent } from '../types/index.js';
import { logger } from '../utils/logger.js';
import { config } from '../config/config.js';
import { TelegramAlertService } from './TelegramAlertService.js';

export type SwapEventHandler = (swapEvent: SwapEvent) => Promise<void>;

interface Subscription {
  walletAddress: string;
  publicKey: string;
  subscriptionId?: number;
}

const WSOL_MINT = 'So11111111111111111111111111111111111111112';
// Common stablecoins on Solana - these should be filtered out when detecting the "real" token
const STABLECOIN_MINTS = new Set([
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
]);
const SWAP_PROGRAMS = [
  'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
  'JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB',
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8',
  'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK',
  'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc',
  '9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP',
  '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',
];

export class WalletMonitor {
  private connection: Connection;
  private targetWallets: string[];
  private swapEventHandler: SwapEventHandler;
  private isMonitoring: boolean = false;
  private processedSignatures: Set<string> = new Set();
  private wsConnection: WebSocket | null = null;
  private heliusWsUrl: string;
  private subscriptions: Map<string, Subscription> = new Map();
  private reconnectAttempts: number = 0;
  private maxReconnectAttempts: number = 10;
  private baseDelay: number = 1000;
  private maxDelay: number = 30000;
  private isReconnecting: boolean = false;
  private pingInterval: NodeJS.Timeout | null = null;
  private lastPong: number = Date.now();
  private pingIntervalMs: number = 10000;
  private pongTimeoutMs: number = 30000;
  private reconnectTimeout: NodeJS.Timeout | null = null;
  private pollingInterval: NodeJS.Timeout | null = null;
  private usePollingFallback: boolean = false;
  private monitoringStartTime: number = 0;
  private telegramAlert: TelegramAlertService;
  private historicalTokenMints: Map<string, Set<string>> = new Map(); // wallet -> Set of token mint addresses (tokens that were traded before)

  constructor(connection: Connection, targetWallets: string[], swapEventHandler: SwapEventHandler, heliusWsUrl?: string) {
    this.connection = connection;
    this.targetWallets = targetWallets;
    this.swapEventHandler = swapEventHandler;
    
    if (heliusWsUrl) {
      this.heliusWsUrl = heliusWsUrl;
    } else {
    const apiKeyMatch = config.heliusRpcUrl.match(/[?&]api-key=([^&]+)/);
      const apiKey = apiKeyMatch ? apiKeyMatch[1] : '';
      if (!apiKey) throw new Error('Helius API key not found in HELIUS_RPC_URL');
      this.heliusWsUrl = `wss://mainnet.helius-rpc.com/?api-key=${apiKey}`;
    }

    for (const walletAddress of targetWallets) {
      try {
        const publicKey = new PublicKey(walletAddress);
        this.subscriptions.set(walletAddress, {
          walletAddress,
          publicKey: publicKey.toString(),
        });
      } catch (error) {
        logger.error(`Invalid wallet address ${walletAddress}:`, error);
      }
    }

    // Initialize Telegram alert service (optional - only if env vars are set)
    const telegramBotToken = process.env.TELEGRAM_BOT_TOKEN;
    const telegramChatId = process.env.TELEGRAM_CHAT_ID;
    this.telegramAlert = new TelegramAlertService(
      telegramBotToken && telegramChatId
        ? { botToken: telegramBotToken, chatId: telegramChatId }
        : null
    );
  }

  async start(): Promise<void> {
    if (this.isMonitoring) {
      logger.warn('Wallet monitoring is already running');
      return;
    }
    this.isMonitoring = true;
    this.monitoringStartTime = Date.now();
    logger.info(`Starting real-time wallet monitoring for ${this.targetWallets.length} wallet(s)`);
    
    // Log alert threshold configuration
    const minAlertAmount = config.minAlertAmountSol;
    if (minAlertAmount > 0) {
      logger.info(`💰 Alert threshold: Only swaps ≥ ${minAlertAmount} SOL will trigger alerts`);
    } else {
      logger.info(`💰 Alert threshold: All swaps will trigger alerts (no minimum amount set)`);
    }
    
    // Load historical tokens traded before starting monitoring
    await this.loadHistoricalTradedTokens();
    
    // Test Telegram connection if enabled
    if (this.telegramAlert.isEnabled()) {
      await this.telegramAlert.testConnection();
    }
    
    await this.startWebSocketMonitoring();
  }

  stop(): void {
    if (!this.isMonitoring) return;
    this.isMonitoring = false;
    logger.info('Stopping wallet monitoring');
    this.stopPingMonitoring();
    this.stopPollingFallback();
    this.clearReconnectTimeout();
    if (this.wsConnection) {
      this.wsConnection.removeAllListeners();
      this.wsConnection.close();
      this.wsConnection = null;
    }
  }

  isActive(): boolean {
    return this.isMonitoring;
  }

  private async startWebSocketMonitoring(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.isReconnecting && this.wsConnection?.readyState === WebSocket.OPEN) {
        logger.debug('Reconnection already in progress with open connection, skipping...');
        resolve();
        return;
      }
      
      // If reconnecting but connection is NOT open, proceed with reconnection

      try {
        const maskedUrl = this.heliusWsUrl.replace(/api-key=[^&]+/, 'api-key=***');
        logger.info(`Connecting to Helius WebSocket: ${maskedUrl}`);
        
        this.wsConnection = new WebSocket(this.heliusWsUrl);

        this.wsConnection.on('open', () => {
          logger.info('✅ Connected to Helius WebSocket');
          const wasReconnecting = this.isReconnecting;
          this.reconnectAttempts = 0;
          this.isReconnecting = false;
          this.lastPong = Date.now();
          this.startPingMonitoring();
          this.subscribeToWallets();
          logger.info(`✅ WebSocket monitoring active: isMonitoring=${this.isMonitoring}`);
          
          // Send Telegram alert if this was a reconnection
          if (wasReconnecting) {
            this.telegramAlert.sendWebSocketReconnectedAlert().catch((error) => {
              logger.error('Failed to send Telegram reconnected alert:', error);
            });
          }
          
          resolve();
        });

        this.wsConnection.on('message', (data: WebSocket.Data) => this.handleWebSocketMessage(data));

        this.wsConnection.on('error', (error) => {
          logger.error('WebSocket error:', error);
          // Don't reject here - let the connection attempt complete or timeout
          // If connection fails, the 'close' event will handle reconnection
        });

        this.wsConnection.on('close', (code, reason) => {
          logger.warn(`WebSocket connection closed: code=${code}, reason=${reason.toString()}`);
          this.stopPingMonitoring();
          
          // Send Telegram alert on disconnect
          if (this.isMonitoring) {
            this.telegramAlert.sendWebSocketDisconnectAlert(reason.toString(), code).catch((error) => {
              logger.error('Failed to send Telegram disconnect alert:', error);
            });
          }
          
          if (this.isMonitoring && !this.isReconnecting) {
            this.scheduleReconnect();
          }
        });

        setTimeout(() => {
          if (this.wsConnection?.readyState !== WebSocket.OPEN) {
            reject(new Error('WebSocket connection timeout'));
          }
        }, 10000);
      } catch (error) {
        reject(error);
      }
    });
  }

  private startPingMonitoring(): void {
    this.stopPingMonitoring();
    this.lastPong = Date.now();
    
    // Send WebSocket ping frames every minute to keep connection alive
    this.pingInterval = setInterval(() => {
      if (this.wsConnection && this.wsConnection.readyState === WebSocket.OPEN) {
        try {
          this.wsConnection.ping();
          logger.debug('Sent WebSocket ping to keep connection alive');
        } catch (error) {
          logger.error('Error sending ping:', error);
        }
      }
    }, this.pingIntervalMs);
    
    logger.info(`Started ping monitoring (every ${this.pingIntervalMs / 1000} seconds)`);
  }

  private stopPingMonitoring(): void {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  private subscribeToWallets(): void {
    if (!this.wsConnection || this.wsConnection.readyState !== WebSocket.OPEN) {
      logger.warn('WebSocket not ready for subscription');
      return;
    }
    
    if (!this.isMonitoring) {
      logger.warn('Monitoring is not active, skipping subscription');
      return;
    }

    // Wait a bit longer for WebSocket to be fully ready
    setTimeout(() => {
      if (!this.wsConnection || this.wsConnection.readyState !== WebSocket.OPEN) {
        logger.warn('WebSocket closed before subscription');
        return;
      }

      for (const [walletAddress, subscription] of this.subscriptions) {
        try {
          // Use logsSubscribe only (more reliable for transaction monitoring)
          const logsSubscribeMessage = {
            jsonrpc: '2.0',
            id: Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1000),
            method: 'logsSubscribe',
            params: [
              {
                mentions: [subscription.publicKey]
              },
              {
                commitment: 'confirmed'
              }
            ]
          };
          
          this.wsConnection.send(JSON.stringify(logsSubscribeMessage));
          logger.debug(`✅ Subscribed to logs for wallet: ${walletAddress.substring(0, 8)}...`);
        } catch (error) {
          logger.error(`Error subscribing to wallet ${walletAddress}:`, error);
        }
      }
    }, 1000);
  }

  private async handleWebSocketMessage(data: WebSocket.Data): Promise<void> {
    try {
      const message = JSON.parse(data.toString()) as any;

      if (message.error) {
        // Only log non-parse errors (parse errors are common and handled gracefully)
        if (message.error.code !== -32700) {
          logger.error(`WebSocket error: ${JSON.stringify(message.error)}`);
        }
        
        if (message.error.code === -32700 && !this.usePollingFallback) {
          logger.warn('Parse error detected. Switching to polling fallback...');
          this.usePollingFallback = true;
          this.startPollingFallback();
        } else if (message.error.code === -32700) {
          // Silently handle parse errors - they're expected with Helius WebSocket
          // Just try to resubscribe after a delay
          setTimeout(() => {
            if (this.isMonitoring && this.wsConnection?.readyState === WebSocket.OPEN) {
              this.subscribeToWallets();
            }
          }, 2000);
        }
        return;
      }

      // Update last activity time on any valid message (connection is alive)
      if (message.result || message.method) {
        this.lastPong = Date.now();
      }

      if (message.id && message.result && typeof message.result === 'number') {
        logger.debug(`Subscription confirmed: ${message.result}`);
        return;
      }

      if (message.method === 'accountNotification' || message.method === 'logsNotification') {
        await this.handleAccountChange();
      }
    } catch (error) {
      logger.error('Error handling WebSocket message:', error);
    }
  }

  private async handleAccountChange(): Promise<void> {
    for (const walletAddress of this.targetWallets) {
      try {
        const publicKey = new PublicKey(walletAddress);
        const signatures = await this.connection.getSignaturesForAddress(publicKey, { limit: 10 });
        if (signatures.length === 0) continue;

        let newTxCount = 0;
        for (const sigInfo of signatures) {
          if (this.processedSignatures.has(sigInfo.signature)) continue;
          
          // Only process transactions that happened AFTER monitoring started
          if (sigInfo.blockTime) {
            const txTimestamp = sigInfo.blockTime * 1000;
            const txAge = Date.now() - txTimestamp;

            // Skip transactions older than 60 seconds
            if (txAge > 60000) continue;
            
            // CRITICAL: Only process transactions that happened AFTER monitoring started
            if (txTimestamp < this.monitoringStartTime) {
              logger.debug(`Skipping old transaction ${sigInfo.signature.substring(0, 8)}... (happened before monitoring started)`);
              this.processedSignatures.add(sigInfo.signature); // Mark as processed to avoid reprocessing
          continue;
        }
          }
          
          newTxCount++;
          this.processedSignatures.add(sigInfo.signature);
          this.processTransaction(sigInfo.signature, walletAddress).catch((error) => {
            logger.error(`Error processing transaction ${sigInfo.signature}:`, error);
        });
        }

        if (newTxCount > 0) {
          logger.debug(`✅ Found ${newTxCount} new transaction(s) for wallet ${walletAddress.substring(0, 8)}...`);
        }
      } catch (error) {
        logger.error(`Error handling account change for ${walletAddress}:`, error);
      }
    }
  }

  /**
   * Load historical tokens traded by all wallets using Bitquery API
   */
  private async loadHistoricalTradedTokens(): Promise<void> {
    logger.info('📚 Loading historical tokens traded for all wallets...');
    
    // Check if Bitquery API key is configured
    if (!config.bitqueryApiKey) {
      logger.warn('⚠️  BITQUERY_API_KEY not configured. Skipping historical token data loading.');
      logger.warn('   First buy/sell detection will only work for tokens traded after bot starts.');
      logger.warn('   To enable historical data: Add BITQUERY_API_KEY to your .env file');
      logger.warn('   Get your API key from: https://graphql.bitquery.io/ide');
      // Initialize empty sets for all wallets
      for (const walletAddress of this.targetWallets) {
        this.historicalTokenMints.set(walletAddress, new Set());
      }
      return;
    }
    
    // Validate API key format (Bitquery API keys are typically long strings)
    if (config.bitqueryApiKey.length < 20) {
      logger.warn('⚠️  BITQUERY_API_KEY appears to be invalid (too short).');
      logger.warn('   Please verify your API key is correct.');
    }
    
    // Use the correct Bitquery endpoint for Solana queries
    const bitqueryUrl = 'https://streaming.bitquery.io/eap';
    
    for (const walletAddress of this.targetWallets) {
      try {
        logger.info(`📖 Fetching traded tokens for wallet ${walletAddress.substring(0, 8)}...`);
        
        // Bitquery Solana query - using the exact structure from your example
        const query = `
          query GetTradedTokens {
            Solana(dataset: combined) {
              DEXTradeByTokens(
                orderBy: { descendingByField: "tokens" }
                where: {
                  Trade: {
                    Account: {
                      Owner: { is: "${walletAddress}" }
                    }
                  }
                }
              ) {
                Trade {
                  Currency {
                    MintAddress
                    Name
                    Symbol
                  }
                }
                tokens: sum(of: Trade_Amount)
                trades: count
              }
            }
          }
        `;
        
        // Use Authorization Bearer token (Bitquery uses Bearer tokens)
        const response = await fetch(bitqueryUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${config.bitqueryApiKey}`,
          },
          body: JSON.stringify({ 
            query,
            variables: {}
          }),
        });
        
        if (!response.ok) {
          // Try to get error details from response
          let errorDetails = '';
          try {
            const errorData = await response.json();
            errorDetails = JSON.stringify(errorData);
          } catch {
            errorDetails = await response.text();
          }
          
          if (response.status === 401) {
            logger.error(`❌ Bitquery API authentication failed (401 Unauthorized)`);
            logger.error(`   Please check your BITQUERY_API_KEY in .env file`);
            logger.error(`   Make sure the API key is valid and has the correct permissions`);
            logger.error(`   Get your API key from: https://graphql.bitquery.io/ide`);
            logger.error(`   Response: ${errorDetails.substring(0, 200)}`);
            throw new Error(`Bitquery API authentication failed: Invalid or missing API key`);
          }
          
          throw new Error(`Bitquery API error: ${response.status} ${response.statusText} - ${errorDetails.substring(0, 200)}`);
        }
        
        const responseData = await response.json() as {
          data?: {
            Solana?: {
              DEXTradeByTokens?: Array<{
                Trade?: {
                  Currency?: {
                    MintAddress?: string;
                    Name?: string;
                    Symbol?: string;
                  };
                };
                tokens?: string;
                trades?: string;
              }>;
            };
          };
          errors?: Array<{ message: string }>;
        };
        
        if (responseData.errors) {
          throw new Error(`Bitquery GraphQL errors: ${JSON.stringify(responseData.errors)}`);
        }
        
        const tokenMints = new Set<string>();
        // GraphQL response structure: { data: { Solana: { DEXTradeByTokens: [...] } } }
        const trades = responseData.data?.Solana?.DEXTradeByTokens || [];
        
        logger.debug(`   Parsing ${trades.length} trade entries from Bitquery...`);
        
        for (const trade of trades) {
          const mintAddress = trade.Trade?.Currency?.MintAddress;
          if (mintAddress && mintAddress !== WSOL_MINT) {
            tokenMints.add(mintAddress);
            logger.debug(`     Found token: ${trade.Trade?.Currency?.Symbol || 'N/A'} (${mintAddress.substring(0, 8)}...) - ${trade.trades} trades`);
          }
        }
        
        this.historicalTokenMints.set(walletAddress, tokenMints);
        
        logger.info(
          `   ✅ Wallet ${walletAddress.substring(0, 8)}... - ` +
          `Found ${tokenMints.size} unique tokens traded (${trades.length} entries) - ` +
          `Historical list initialized and ready`
        );
      } catch (error) {
        logger.error(`Error loading historical tokens for ${walletAddress}:`, error);
        // Initialize empty set on error
        this.historicalTokenMints.set(walletAddress, new Set());
      }
    }
    
    logger.info('✅ Historical tokens loaded successfully');
  }

  private extractSwapEvent(tx: ParsedTransactionWithMeta, walletAddress: string): SwapEvent | null {
    try {
      if (!tx.meta || tx.meta.err) return null;
      
      const logs = tx.meta.logMessages || [];
      if (logs.some((log: string) => /failed|error|panicked|revert/i.test(log))) return null;

      const signature = tx.transaction.signatures[0]?.toString() || '';
      const accountKeys = tx.transaction.message.accountKeys.map((key) =>
        typeof key === 'string' ? key : key.pubkey.toString()
      );

      const programIds: string[] = [];
      for (const ix of tx.transaction.message.instructions || []) {
        if ('programId' in ix) {
          programIds.push(typeof ix.programId === 'string' ? ix.programId : ix.programId.toString());
        }
      }

      const hasSwapProgram = programIds.some(id => SWAP_PROGRAMS.includes(id));
      const hasSwapLogs = logs.some((log: string) => /swap|exchange|trade/i.test(log));
      const hasTokenProgram = programIds.some(id => 
        id === 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' || 
        id === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
      );

      if (!hasTokenProgram && !hasSwapProgram && !hasSwapLogs) return null;

      const preBalances = tx.meta.preBalances || [];
      const postBalances = tx.meta.postBalances || [];
      const walletIndex = accountKeys.indexOf(walletAddress);
      const solDelta = walletIndex !== -1 ? (postBalances[walletIndex] - preBalances[walletIndex]) / 1e9 : 0;

      const preTokenBalances = tx.meta.preTokenBalances || [];
      const postTokenBalances = tx.meta.postTokenBalances || [];
      const tokenMints = new Set<string>();
      const tokenChanges: Array<{ mint: string; amount: number; direction: 'in' | 'out' }> = [];

      for (const balance of [...preTokenBalances, ...postTokenBalances]) {
        if (balance.mint && balance.mint !== WSOL_MINT) {
          // Exclude WSOL from token detection
          tokenMints.add(balance.mint);
        }
      }

      for (const mint of tokenMints) {
        const pre = preTokenBalances.find(b => b.mint === mint && b.owner === walletAddress);
        const post = postTokenBalances.find(b => b.mint === mint && b.owner === walletAddress);
        const preAmount = pre ? parseFloat(pre.uiTokenAmount.uiAmountString || '0') : 0;
        const postAmount = post ? parseFloat(post.uiTokenAmount.uiAmountString || '0') : 0;
        const delta = postAmount - preAmount;
        if (Math.abs(delta) > 0.000001) {
          tokenChanges.push({ mint, amount: Math.abs(delta), direction: delta > 0 ? 'in' : 'out' });
        }
      }

      // Filter out WSOL from token changes
      const nonWSOLTokenChanges = tokenChanges.filter(tc => tc.mint !== WSOL_MINT);
      
      if (nonWSOLTokenChanges.length === 0) return null;

      // Identify the primary token (the "real" token being traded, not stablecoins)
      // For token-to-token swaps, prefer the non-stablecoin token
      let primaryTokenMint: string | undefined;
      let primaryTokenAmount: number = 0;
      let primaryDirection: 'in' | 'out' = solDelta < 0 ? 'out' : 'in';
      
      // Separate stablecoins from real tokens
      const stablecoinChanges = nonWSOLTokenChanges.filter(tc => STABLECOIN_MINTS.has(tc.mint));
      const realTokenChanges = nonWSOLTokenChanges.filter(tc => !STABLECOIN_MINTS.has(tc.mint));
      
      // Determine if this is a token-to-token swap (2 tokens changing)
      const isTokenToTokenSwap = nonWSOLTokenChanges.length >= 2;
      
      if (isTokenToTokenSwap) {
        // Token-to-token swap: prefer the real token over stablecoins
        if (realTokenChanges.length > 0) {
          // Use the real token (non-stablecoin)
          const realToken = realTokenChanges[0];
          primaryTokenMint = realToken.mint;
          primaryTokenAmount = realToken.amount;
          primaryDirection = realToken.direction;
        } else if (stablecoinChanges.length > 0) {
          // Only stablecoins found - this shouldn't happen often, but handle it
          // In this case, we're swapping between stablecoins, use the first one
          const stablecoin = stablecoinChanges[0];
          primaryTokenMint = stablecoin.mint;
          primaryTokenAmount = stablecoin.amount;
          primaryDirection = stablecoin.direction;
        } else {
          // Fallback: use first token
          primaryTokenMint = nonWSOLTokenChanges[0]?.mint;
          primaryTokenAmount = nonWSOLTokenChanges[0]?.amount || 0;
          primaryDirection = nonWSOLTokenChanges[0]?.direction || (solDelta < 0 ? 'out' : 'in');
        }
      } else {
        // Single token swap (token <-> SOL)
        // Prefer real token over stablecoin if both exist (shouldn't happen, but handle it)
        if (realTokenChanges.length > 0) {
          const realToken = realTokenChanges[0];
          primaryTokenMint = realToken.mint;
          primaryTokenAmount = realToken.amount;
          primaryDirection = realToken.direction;
        } else {
          // Only stablecoin or single token
          primaryTokenMint = nonWSOLTokenChanges[0]?.mint;
          primaryTokenAmount = nonWSOLTokenChanges[0]?.amount || 0;
          primaryDirection = nonWSOLTokenChanges[0]?.direction || (solDelta < 0 ? 'out' : 'in');
        }
      }
      
      if (!primaryTokenMint) return null;
      
      const isSwap = hasSwapProgram || hasSwapLogs;
      
      // Determine swap direction: 
      // - If tokens come IN (we receive tokens), SOL goes OUT (we spend SOL) = BUY
      // - If tokens go OUT (we send tokens), SOL comes IN (we receive SOL) = SELL
      // For token-to-token swaps, direction is based on the real token direction
      const solDirection = primaryDirection === 'in' ? 'out' : 'in';

      // Calculate SOL amount from wallet's SOL balance change
      // IMPORTANT: The wallet's balance change includes:
      // - For BUY: SOL spent on swap + transaction fee (both negative)
      // - For SELL: SOL received from swap - transaction fee (net positive)
      
      const transactionFee = (tx.meta.fee || 0) / 1e9;
      
      // Calculate actual swap amount by looking at ALL account balance changes
      // The swap amount is the largest SOL movement in the transaction (excluding fees)
        let swapSolAmount: number | null = null;
      
      // Method 1: Look for large SOL movements in other accounts (pool, program, etc.)
      for (let i = 0; i < preBalances.length; i++) {
        if (i === walletIndex) continue; // Skip wallet itself
        
        const accountChange = (postBalances[i] - preBalances[i]) / 1e9;
        const absChange = Math.abs(accountChange);
        
        // Look for significant SOL movements (swap amounts are typically > 0.001 SOL)
        // Ignore small changes (likely fees or dust)
        if (absChange > 0.001 && absChange < 100) { // Reasonable swap range
          if (!swapSolAmount || absChange > swapSolAmount) {
            swapSolAmount = absChange;
          }
        }
      }
      
      // Method 2: If no large movement found, calculate from wallet balance
      // For BUY: |solDelta| - fee = swap amount (if solDelta is significantly larger than fee)
      // For SELL: solDelta + fee = swap amount (if solDelta is positive)
      if (!swapSolAmount || swapSolAmount < 0.001) {
        if (solDirection === 'out') {
          // BUY: Wallet balance decreases
          // If |solDelta| is much larger than fee, the difference is the swap amount
          if (Math.abs(solDelta) > transactionFee * 2) {
            swapSolAmount = Math.abs(solDelta) - transactionFee;
          }
        } else {
          // SELL: Wallet balance increases
          // solDelta already has swap amount - fee, so add fee back
          if (solDelta > transactionFee) {
            swapSolAmount = solDelta + transactionFee;
          } else if (solDelta > 0) {
            // Small positive delta, might be partial or after fees
            swapSolAmount = solDelta + transactionFee;
          }
        }
      }
      
      // Fallback: If still no amount, use a reasonable estimate or return null
      if (!swapSolAmount || swapSolAmount < 0.000001) {
        // For BUY, if we can't find it, it's likely a very small amount or the swap failed
        // For SELL, if solDelta is positive, use it
        if (solDelta > 0) {
          swapSolAmount = solDelta + transactionFee;
      } else {
          // Can't determine, return null to skip this transaction
          return null;
        }
      }
      
      const finalSolAmount = swapSolAmount;
      
      // Validate we have meaningful swap data
      // For token-to-token swaps, solAmount might be small (just fees), so allow it
      // The important thing is that we have a valid token and amount
      if (!primaryTokenMint || primaryTokenAmount === 0) {
        logger.warn(`   ❌ Invalid swap data - missing token info`);
        return null;
      }
      
      // For token-to-token swaps, if SOL amount is very small, use a minimal value
      // This represents the transaction fee, which is the only SOL movement
      const effectiveSolAmount = finalSolAmount && finalSolAmount >= 0.000001 
        ? finalSolAmount 
        : (isTokenToTokenSwap ? transactionFee : 0);
      
      if (effectiveSolAmount === 0 && !isTokenToTokenSwap) {
        logger.warn(`   ❌ Invalid swap data - no SOL amount detected`);
        return null;
      }

      return {
        wallet: walletAddress,
        tokenMint: primaryTokenMint,
        amount: primaryTokenAmount,
        direction: solDirection === 'out' ? 'buy' : 'sell',
        signature,
        timestamp: Date.now(),
        solAmount: effectiveSolAmount,
      };
    } catch (error) {
      logger.error('Error extracting swap event:', error);
      return null;
    }
  }

  private async processTransaction(signature: string, walletAddress: string, retryCount: number = 0): Promise<void> {
    const maxRetries = 3;
    const retryDelay = 1000;
    
    try {
      const tx = await this.connection.getParsedTransaction(signature, {
        maxSupportedTransactionVersion: 0,
        commitment: 'confirmed',
      });
      if (!tx) return;

      const swapEvent = this.extractSwapEvent(tx, walletAddress);
      if (swapEvent) {
        logger.info(`🔄 Token transaction detected: ${swapEvent.direction} ${swapEvent.solAmount} SOL for token ${swapEvent.tokenMint.substring(0, 8)}...`);
        
        // Get historical token mints for this wallet
        let historicalMints = this.historicalTokenMints.get(walletAddress);
        if (!historicalMints) {
          // This shouldn't happen if historical data loaded correctly, but handle it
          logger.warn(`⚠️  No historical data found for wallet ${walletAddress.substring(0, 8)}... - initializing empty set`);
          historicalMints = new Set();
          this.historicalTokenMints.set(walletAddress, historicalMints);
        }
        
        // Check if this is a first trade (either buy or sell)
        // If token is NOT in historical list → First trade → Send alert and add to list
        // If token IS in historical list → Already traded before → Don't send alert
        const tokenExists = historicalMints.has(swapEvent.tokenMint);
        const isFirstTrade = !tokenExists;
        
        // Check if swap amount meets the minimum alert threshold
        const minAlertAmount = config.minAlertAmountSol;
        
        if (isFirstTrade) {
          // First time trading this token (either buy or sell) - add to historical list
          historicalMints.add(swapEvent.tokenMint);
          logger.info(`🎯 First ${swapEvent.direction} detected for token ${swapEvent.tokenMint.substring(0, 8)}... by wallet ${walletAddress.substring(0, 8)}... (Historical list size: ${historicalMints.size})`);
          
          // Only send Telegram alert if amount meets threshold
          if (swapEvent.solAmount >= minAlertAmount) {
            if (swapEvent.direction === 'buy') {
              this.telegramAlert.sendFirstBuyAlert(swapEvent);
            } else {
              this.telegramAlert.sendFirstSellAlert(swapEvent);
            }
          } else {
            logger.debug(`⏭️  Skipping alert: swap amount ${swapEvent.solAmount.toFixed(6)} SOL is below threshold ${minAlertAmount} SOL`);
          }
        } else {
          // Token already traded before - NO ALERT (this should be the case for most swaps)
          logger.info(`⏭️  Token ${swapEvent.tokenMint.substring(0, 8)}... already in historical list (${historicalMints.size} tokens) - NO ALERT`);
        }
        
        // Call swap event handler
        this.swapEventHandler(swapEvent).catch((error) => {
          logger.error('Error handling swap event:', error);
        });
      }
    } catch (error: any) {
      const errorMessage = error?.message || String(error);
      const isServerError = errorMessage.includes('502') || 
                           errorMessage.includes('500') || 
                           errorMessage.includes('Bad Gateway') ||
                           errorMessage.includes('Internal server error') ||
                           errorMessage.includes('ECONNRESET') ||
                           errorMessage.includes('ETIMEDOUT');
      
      if (isServerError && retryCount < maxRetries) {
        const delay = retryDelay * (retryCount + 1);
        logger.warn(`⚠️  RPC server error (attempt ${retryCount + 1}/${maxRetries}), retrying in ${delay}ms...`);
        await new Promise(resolve => setTimeout(resolve, delay));
        return this.processTransaction(signature, walletAddress, retryCount + 1);
      } else {
        // Only log if it's not a retryable server error or we've exhausted retries
        if (!isServerError || retryCount >= maxRetries) {
          logger.error(`Error processing transaction ${signature.substring(0, 16)}...: ${errorMessage.substring(0, 100)}`);
        }
      }
    }
  }

  private startPollingFallback(): void {
    logger.info('🔄 Starting polling fallback (checking every 2 seconds)...');
    if (this.pollingInterval) clearInterval(this.pollingInterval);
    this.pollingInterval = setInterval(async () => {
      if (this.isMonitoring) await this.handleAccountChange();
    }, 2000);
    this.handleAccountChange().catch((error) => {
      logger.error('Error in polling fallback:', error);
    });
  }

  private stopPollingFallback(): void {
    if (this.pollingInterval) {
      clearInterval(this.pollingInterval);
      this.pollingInterval = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.isReconnecting) {
      logger.debug('Reconnection already scheduled');
      return;
    }

    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      logger.error('Max reconnection attempts reached. Switching to polling fallback.');
      if (!this.usePollingFallback) {
        this.usePollingFallback = true;
        this.startPollingFallback();
      }
      return;
    }

    this.isReconnecting = true;
    this.reconnectAttempts++;
    
    // Fixed 1 second retry delay (no exponential backoff)
    const reconnectDelay = 1000;
    
    logger.info(`Scheduling reconnection attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts} in ${reconnectDelay}ms`);
    
    // Send Telegram alert for reconnection attempt
    this.telegramAlert.sendWebSocketReconnectAlert(this.reconnectAttempts, this.maxReconnectAttempts).catch((error) => {
      logger.error('Failed to send Telegram reconnect alert:', error);
    });
    
    this.clearReconnectTimeout();
    this.reconnectTimeout = setTimeout(async () => {
      this.reconnectTimeout = null;
      if (this.isMonitoring) {
        try {
          await this.startWebSocketMonitoring();
          // Successfully reconnected - isReconnecting is reset in 'open' handler
        } catch (error) {
          logger.error('Reconnection failed:', error);
          this.isReconnecting = false;
          if (this.isMonitoring) {
          this.scheduleReconnect();
          }
        }
      } else {
        this.isReconnecting = false;
      }
    }, reconnectDelay);
  }

  private clearReconnectTimeout(): void {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
  }
}
}
