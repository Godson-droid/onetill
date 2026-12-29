# OneTill x402 style 402 receipt, 26 December 2026

Real captured receipt from `npm run x402-demo` on 26 December 2026.
Honest label: x402 style on Stellar testnet, not an official
facilitator, no customer mainnet money. The endpoint serves `/paid` on
localhost:8402 for customer 7, exact amount 2500000 stroops
(0.2500000 XLM) to the campaign pool W address. The paid retry
carries the real 26 December 2026 live exact payment transaction
`9ef5550de9195a8cc7aebd9833e465144b4ee03e2171cde522c0743e1ce69f00`; the endpoint reads its transfer event back from public
Soroban RPC and inspects it with the till exact match rule. The
replay retry sends the same transaction hash again. A fourth retry
carries the live one stroop short transaction `b6727b2f0e99d74101f66e6f6316eb26ce380f61cf09c05f5f7eab3a82fb5227`.

Server start:

```text
> onetill@0.1.0 x402-demo
> NODE_USE_ENV_PROXY=1 node scripts/x402-demo.mjs

x402 style demo on http://localhost:8402/paid (testnet, unpaid returns 402)
```

## 1. Unpaid request

```bash
curl -i http://localhost:8402/paid
```

HTTP 402

```json
{
  "x402Version": 1,
  "style": "x402-style, OneTill testnet, not an official facilitator",
  "accepts": [
    {
      "scheme": "exact",
      "network": "stellar-testnet",
      "resource": "/paid",
      "payTo": "WCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X472AAAAAAAAAAAA755A",
      "poolContractId": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
      "customerId": "7",
      "amountStroops": "2500000",
      "asset": "native",
      "sep7": "web+stellar:pay?destination=WCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X472AAAAAAAAAAAA755A&amount=0.2500000&asset_code=XLM&network_passphrase=Test+SDF+Network+%3B+September+2015",
      "expectation": {
        "poolContractId": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
        "customerId": "7",
        "amount": "2500000",
        "asset": "native"
      }
    }
  ]
}
```

## 2. Paid retry, exact live transaction

```bash
curl -i -H "X-Payment: 9ef5550de9195a8cc7aebd9833e465144b4ee03e2171cde522c0743e1ce69f00" http://localhost:8402/paid
```

HTTP 200

```json
{
  "paid": true,
  "verdict": "PAID",
  "txHash": "9ef5550de9195a8cc7aebd9833e465144b4ee03e2171cde522c0743e1ce69f00",
  "customerId": "7",
  "content": "paid content: the books reconcile to the stroop"
}
```

## 3. Replay retry, same transaction hash

```bash
curl -i -H "X-Payment: 9ef5550de9195a8cc7aebd9833e465144b4ee03e2171cde522c0743e1ce69f00" http://localhost:8402/paid
```

HTTP 402

```json
{
  "x402Version": 1,
  "style": "x402-style, OneTill testnet, not an official facilitator",
  "accepts": [
    {
      "scheme": "exact",
      "network": "stellar-testnet",
      "resource": "/paid",
      "payTo": "WCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X472AAAAAAAAAAAA755A",
      "poolContractId": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
      "customerId": "7",
      "amountStroops": "2500000",
      "asset": "native",
      "sep7": "web+stellar:pay?destination=WCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X472AAAAAAAAAAAA755A&amount=0.2500000&asset_code=XLM&network_passphrase=Test+SDF+Network+%3B+September+2015",
      "expectation": {
        "poolContractId": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
        "customerId": "7",
        "amount": "2500000",
        "asset": "native"
      }
    }
  ],
  "error": "DUPLICATE",
  "reasons": [
    "tx_already_seen"
  ]
}
```

## 4. One stroop short retry

```bash
curl -i -H "X-Payment: b6727b2f0e99d74101f66e6f6316eb26ce380f61cf09c05f5f7eab3a82fb5227" http://localhost:8402/paid
```

HTTP 402

```json
{
  "x402Version": 1,
  "style": "x402-style, OneTill testnet, not an official facilitator",
  "accepts": [
    {
      "scheme": "exact",
      "network": "stellar-testnet",
      "resource": "/paid",
      "payTo": "WCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X472AAAAAAAAAAAA755A",
      "poolContractId": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
      "customerId": "7",
      "amountStroops": "2500000",
      "asset": "native",
      "sep7": "web+stellar:pay?destination=WCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X472AAAAAAAAAAAA755A&amount=0.2500000&asset_code=XLM&network_passphrase=Test+SDF+Network+%3B+September+2015",
      "expectation": {
        "poolContractId": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
        "customerId": "7",
        "amount": "2500000",
        "asset": "native"
      }
    }
  ],
  "error": "PARTIAL_PAYMENT",
  "reasons": [
    "partial_payment"
  ]
}
```
