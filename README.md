# Solana Wallet Tracker

A real-time wallet tracking bot for Solana that monitors specific wallets and logs all swap transactions (buy/sell) on various DEX platforms including pump.fun, Jupiter, Meteora, and more.

## Features

- 🚀 **Real-Time Monitoring**: Helius Enhanced WebSocket for instant transaction detection (< 100ms latency)
- 📊 **Comprehensive Swap Detection**: Detects swaps across multiple DEX platforms (Jupiter, Pump.fun, Meteora, etc.)
- 🎯 **First Trade Detection**: Only sends alerts for tokens that have never been traded before (first buy or first sell)
- 📚 **Historical Data Integration**: Uses Bitquery API to load historical trade data on startup for accurate first trade detection
- 🔔 **Telegram Alerts**: Optional Telegram notifications for first trade events (configure via environment variables)
- 💰 **Amount Filtering**: Set minimum SOL amount threshold to only receive alerts for significant swaps
- 🛡️ **Error Handling**: Comprehensive error handling and logging
- 🔄 **Automatic Reconnection**: Automatic WebSocket reconnection with fallback to polling
- 📝 **Detailed Logging**: Logs all swap events with wallet, token, direction, amount, and transaction signature

## Prerequisites

- Node.js 18+ and npm
- Helius RPC API key (free tier available)
- (Optional) Bitquery API key for historical trade data (recommended for accurate first trade detection)
- (Optional) Telegram bot token and chat ID for alerts

## Installation

1. Clone or download this repository

2. Install dependencies:
```bash
npm install
```

3. Create a `.env` file:
```bash
cp .env.example .env
```

4. Configure your `.env` file:
   - `HELIUS_RPC_URL`: Your Helius RPC endpoint (required)
   - `TARGET_WALLETS`: Comma-separated list of wallet addresses to monitor (required)
   - `BITQUERY_API_KEY`: (Optional) Bitquery API Bearer token for historical trade data (recommended)
   - `TELEGRAM_BOT_TOKEN`: (Optional) Telegram bot token for alerts
   - `TELEGRAM_CHAT_ID`: (Optional) Telegram chat ID for alerts
   - `MIN_ALERT_AMOUNT_SOL`: (Optional) Minimum SOL amount threshold for alerts (defaults to 0 - alerts all swaps)

## Configuration

### Environment Variables

| Variable | Description | Example |
|----------|-------------|---------|
| `HELIUS_RPC_URL` | Helius RPC endpoint | `https://mainnet.helius-rpc.com/?api-key=YOUR_KEY` |
| `TARGET_WALLETS` | Wallets to monitor (comma-separated) | `wallet1,wallet2,wallet3` |
| `BITQUERY_API_KEY` | (Optional) Bitquery API Bearer token | `ory_at_...` (Get from https://graphql.bitquery.io/ide) |
| `TELEGRAM_BOT_TOKEN` | (Optional) Telegram bot token | `your_bot_token` |
| `TELEGRAM_CHAT_ID` | (Optional) Telegram chat ID | `your_chat_id` |
| `MIN_ALERT_AMOUNT_SOL` | (Optional) Minimum SOL amount for alerts | `0.1` (only alert swaps ≥ 0.1 SOL) |

## Usage

### Development Mode
```bash
npm run dev
```

### Production Mode
```bash
npm run build
npm start
```

### Watch Mode (auto-reload on changes)
```bash
npm run watch
```

## How It Works

1. **Historical Data Loading**: On startup, fetches all tokens that have been traded before for each wallet using Bitquery API (if configured)
2. **Real-Time Wallet Monitoring**: Uses Helius Enhanced WebSocket to receive instant notifications when target wallets execute transactions (< 100ms detection)
3. **Swap Detection**: Immediately detects swaps from WebSocket notifications across multiple DEX platforms
4. **First Trade Detection**: Checks if the token has been traded before:
   - If token NOT in historical list → First trade (buy or sell) → Send Telegram alert → Add to list
   - If token IS in historical list → Already traded → No alert
5. **Event Logging**: Logs all detected swap events with detailed information including:
   - Wallet address
   - Token mint address
   - Swap direction (buy/sell)
   - SOL amount
   - Token amount
   - Transaction signature
   - Timestamp
6. **Telegram Alerts**: (Optional) Sends notifications to Telegram only for first trades (only if swap amount meets the minimum threshold if configured)
7. **Automatic Reconnection**: Automatically reconnects WebSocket on disconnect with fallback to polling

## Supported DEX Platforms

The tracker detects swaps from:
- Jupiter (JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4, JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB)
- Pump.fun (6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P)
- Meteora (whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc, 9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP)
- Raydium (675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8)
- Orca (CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK)

## Important Notes

- 🎯 **First Trade Alerts Only** - Telegram alerts are sent only for tokens that have never been traded before (first buy or first sell)
- 📚 **Historical Data** - If Bitquery API key is configured, the bot loads historical trade data on startup for accurate first trade detection
- 📊 **Tracks both BUY and SELL swaps** - All swap directions are logged, but only first trades trigger alerts
- 🔒 No wallet private key required - This is a read-only tracker
- 🚀 Real-time monitoring with < 100ms latency
- 📝 All swap events are logged to console with detailed information

## Troubleshooting

### WebSocket connection issues
- Check your Helius RPC URL and API key
- Verify network connectivity
- The tracker will automatically fallback to polling if WebSocket fails

### No swap events detected
- Verify the target wallets are active
- Check that wallets are executing swaps on supported DEX platforms
- Ensure the RPC endpoint is working correctly

### Telegram alerts not working
- Verify `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are set correctly
- Make sure the bot has permission to send messages to the chat
- Check that the bot token is valid

### First trade detection not working
- If `BITQUERY_API_KEY` is not set, first trade detection will only work for tokens traded after bot starts
- Get your Bitquery API key from: https://graphql.bitquery.io/ide
- The key should be a Bearer token (starts with `ory_at_...`)
- Historical data loading may take 30-60 seconds on startup depending on wallet activity

## License

MIT

