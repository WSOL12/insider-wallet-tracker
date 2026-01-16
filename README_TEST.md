# Testing Pump.fun Swap

## Quick Start

1. **Set up your `.env` file** with test configuration:
```bash
# Required
HELIUS_RPC_URL=https://mainnet.helius-rpc.com/?api-key=YOUR_KEY
WALLET_PRIVATE_KEY=your_base58_private_key
TEST_TOKEN_MINT=YourPumpFunTokenMintAddress

# Optional
TEST_SOL_AMOUNT=0.01  # Amount in SOL to swap (default: 0.01)
DRY_RUN=false        # Set to true to only build transaction without sending
```

2. **Run the test**:
```bash
npm run test:swap
```

## Finding a Pump.fun Token to Test

1. Go to [pump.fun](https://pump.fun)
2. Find any token
3. Copy the token mint address
4. Set it as `TEST_TOKEN_MINT` in your `.env`

## Test Modes

### Dry Run (Safe Testing)
```bash
DRY_RUN=true npm run test:swap
```
- Builds the transaction
- Validates all accounts and PDAs
- Does NOT send to blockchain
- Perfect for testing without spending SOL

### Live Test (Real Swap)
```bash
DRY_RUN=false npm run test:swap
```
- Builds and sends transaction
- Actually swaps SOL for tokens
- Uses real SOL from your wallet

## What the Test Does

1. **Validates Configuration**
   - Checks wallet balance
   - Verifies token mint address
   - Validates RPC connection

2. **Tests PumpFunSwapBuilder**
   - Derives all PDAs (bonding curve, associated accounts, etc.)
   - Builds swap transaction locally
   - Measures build time (should be < 50ms)

3. **Sends Transaction** (if not dry run)
   - Sends to Solana network
   - Waits for confirmation
   - Shows transaction signature and Solscan link

## Expected Output

```
🧪 Testing PumpFunSwapBuilder...
Wallet: YourWalletAddress...
Token Mint: YourTokenMint...
Amount: 0.01 SOL
Dry Run: false
Wallet Balance: 1.2345 SOL
📦 Building swap transaction...
✅ Transaction built in 45ms
📤 Sending transaction...
✅ Transaction sent in 120ms
Signature: YourTransactionSignature...
View on Solscan: https://solscan.io/tx/YourTransactionSignature...
⏳ Waiting for confirmation...
✅ Transaction confirmed!
Slot: 12345678
```

## Troubleshooting

### "Insufficient balance"
- Make sure your wallet has enough SOL
- Check `TEST_SOL_AMOUNT` is not too high

### "Invalid token mint"
- Verify the token mint address is correct
- Make sure it's a pump.fun token (not a regular SPL token)

### "Transaction failed"
- Check RPC connection
- Verify token is still tradeable on pump.fun
- Check priority fees (may need to increase)

### "Could not extract buy instruction"
- This happens if reference transaction is not provided
- The builder will try to build manually
- May need to provide a reference transaction from a real swap

## Safety Tips

1. **Always test with small amounts first** (0.01 SOL)
2. **Use dry run mode** to validate before real swaps
3. **Test on devnet first** if possible (though pump.fun is mainnet only)
4. **Check token liquidity** before swapping larger amounts










