# OneTill MCP transcript, 26 December 2026

Real captured session against `npm run mcp` (stdio, newline delimited JSON-RPC 2.0, protocol 2024-11-05), run locally on 26 December 2026. No keys, no funds moved, no network in the server itself. The two `inspect_payment` observations are the real transfer events read back from Stellar testnet RPC for the 26 December 2026 live exact payment (`9ef5550de9195a8cc7aebd9833e465144b4ee03e2171cde522c0743e1ce69f00`, PAID) and the live one stroop short payment (`b6727b2f0e99d74101f66e6f6316eb26ce380f61cf09c05f5f7eab3a82fb5227`, PARTIAL_PAYMENT, quarantined). Inclusion proof credits are a two customer worked example. Amounts are integer stroops as strings.

Reproduce: `npm run mcp`, then send the request lines below, one JSON object per line.

## 1. Request

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocolVersion": "2024-11-05",
    "capabilities": {},
    "clientInfo": {
      "name": "onetill-transcript",
      "version": "1.0"
    }
  }
}
```

Response:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "protocolVersion": "2024-11-05",
    "capabilities": {
      "tools": {}
    },
    "serverInfo": {
      "name": "onetill",
      "version": "0.1.0"
    }
  }
}
```

## 2. Request

```json
{
  "jsonrpc": "2.0",
  "method": "notifications/initialized"
}
```

Response: (no response, notification)

## 3. Request

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/list"
}
```

Response:

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "tools": [
      {
        "name": "issue_address",
        "description": "Issue the muxed W deposit address for one customer number in the pool.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "poolContractId": {
              "type": "string"
            },
            "customerId": {
              "type": [
                "string",
                "number"
              ]
            }
          },
          "required": [
            "poolContractId",
            "customerId"
          ]
        }
      },
      {
        "name": "expect_payment",
        "description": "State an expected payment. Returns the W address to show the customer and the expectation to inspect with.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "poolContractId": {
              "type": "string"
            },
            "customerId": {
              "type": [
                "string",
                "number"
              ]
            },
            "amountStroops": {
              "type": "string"
            },
            "asset": {
              "type": "string"
            },
            "memo": {
              "type": "string"
            },
            "expiresAtLedger": {
              "type": "number"
            }
          },
          "required": [
            "poolContractId",
            "customerId",
            "amountStroops"
          ]
        }
      },
      {
        "name": "inspect_payment",
        "description": "Inspect an observed transaction against an expectation. Only PAID pays; every refusal names why.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "poolContractId": {
              "type": "string"
            },
            "observation": {
              "type": "object"
            },
            "expectation": {
              "type": "object"
            },
            "seenTxHashes": {
              "type": "array",
              "items": {
                "type": "string"
              }
            }
          },
          "required": [
            "poolContractId",
            "observation",
            "expectation"
          ]
        }
      },
      {
        "name": "inclusion_proof",
        "description": "Build the Merkle sum tree over customer credits and return one customer inclusion proof, or verify a claim when claim is given.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "credits": {
              "type": "object",
              "additionalProperties": {
                "type": "string"
              }
            },
            "customerId": {
              "type": [
                "string",
                "number"
              ]
            },
            "claim": {
              "type": "object"
            },
            "rootHash": {
              "type": "string"
            },
            "totalLiabilities": {
              "type": "string"
            }
          }
        }
      },
      {
        "name": "solvency",
        "description": "Compare total liabilities against the pooled balance, to the stroop.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "totalLiabilities": {
              "type": "string"
            },
            "pooledBalance": {
              "type": "string"
            }
          },
          "required": [
            "totalLiabilities",
            "pooledBalance"
          ]
        }
      }
    ]
  }
}
```

## 4. Request

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "issue_address",
    "arguments": {
      "poolContractId": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
      "customerId": 7
    }
  }
}
```

Response:

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"address\":\"WCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X472AAAAAAAAAAAA755A\",\"customerId\":\"7\"}"
      }
    ],
    "isError": false
  }
}
```

## 5. Request

```json
{
  "jsonrpc": "2.0",
  "id": 4,
  "method": "tools/call",
  "params": {
    "name": "expect_payment",
    "arguments": {
      "poolContractId": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
      "customerId": 7,
      "amountStroops": "2500000"
    }
  }
}
```

Response:

```json
{
  "jsonrpc": "2.0",
  "id": 4,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"address\":\"WCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X472AAAAAAAAAAAA755A\",\"expectation\":{\"poolContractId\":\"CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID\",\"customerId\":\"7\",\"amount\":\"2500000\",\"asset\":\"native\"}}"
      }
    ],
    "isError": false
  }
}
```

## 6. Request

```json
{
  "jsonrpc": "2.0",
  "id": 5,
  "method": "tools/call",
  "params": {
    "name": "inspect_payment",
    "arguments": {
      "poolContractId": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
      "observation": {
        "txHash": "9ef5550de9195a8cc7aebd9833e465144b4ee03e2171cde522c0743e1ce69f00",
        "ledger": 6447218,
        "events": [
          {
            "txHash": "9ef5550de9195a8cc7aebd9833e465144b4ee03e2171cde522c0743e1ce69f00",
            "eventIndex": 0,
            "from": "GCZ7436VVDKABFSJAJWNKSGZRK2WNZ3KSKP2EWKMMBJ7HQSZ7VVOTTBT",
            "to": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
            "asset": "native",
            "amount": "2500000",
            "muxedId": "7",
            "ledger": 6447218
          }
        ]
      },
      "expectation": {
        "poolContractId": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
        "customerId": "7",
        "amount": "2500000",
        "asset": "native"
      }
    }
  }
}
```

Response:

```json
{
  "jsonrpc": "2.0",
  "id": 5,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"verdict\":\"PAID\",\"paid\":true,\"checks\":{\"duplicate\":false,\"pool\":true,\"customer\":true,\"asset\":true,\"amount\":true,\"memo\":true,\"expiry\":true},\"reasons\":[],\"matchedEvent\":{\"txHash\":\"9ef5550de9195a8cc7aebd9833e465144b4ee03e2171cde522c0743e1ce69f00\",\"eventIndex\":0,\"from\":\"GCZ7436VVDKABFSJAJWNKSGZRK2WNZ3KSKP2EWKMMBJ7HQSZ7VVOTTBT\",\"to\":\"CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID\",\"asset\":\"native\",\"amount\":\"2500000\",\"muxedId\":\"7\",\"ledger\":6447218},\"disposition\":\"PAID\",\"action\":\"RELEASE_GOODS\",\"quarantine\":null}"
      }
    ],
    "isError": false
  }
}
```

## 7. Request

```json
{
  "jsonrpc": "2.0",
  "id": 6,
  "method": "tools/call",
  "params": {
    "name": "inspect_payment",
    "arguments": {
      "poolContractId": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
      "observation": {
        "txHash": "b6727b2f0e99d74101f66e6f6316eb26ce380f61cf09c05f5f7eab3a82fb5227",
        "ledger": 6447217,
        "events": [
          {
            "txHash": "b6727b2f0e99d74101f66e6f6316eb26ce380f61cf09c05f5f7eab3a82fb5227",
            "eventIndex": 0,
            "from": "GCZ7436VVDKABFSJAJWNKSGZRK2WNZ3KSKP2EWKMMBJ7HQSZ7VVOTTBT",
            "to": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
            "asset": "native",
            "amount": "2499999",
            "muxedId": "7",
            "ledger": 6447217
          }
        ]
      },
      "expectation": {
        "poolContractId": "CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID",
        "customerId": "7",
        "amount": "2500000",
        "asset": "native"
      }
    }
  }
}
```

Response:

```json
{
  "jsonrpc": "2.0",
  "id": 6,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"verdict\":\"PARTIAL_PAYMENT\",\"paid\":false,\"checks\":{\"duplicate\":false,\"pool\":true,\"customer\":true,\"asset\":true,\"amount\":false,\"memo\":true,\"expiry\":true},\"reasons\":[\"partial_payment\"],\"matchedEvent\":{\"txHash\":\"b6727b2f0e99d74101f66e6f6316eb26ce380f61cf09c05f5f7eab3a82fb5227\",\"eventIndex\":0,\"from\":\"GCZ7436VVDKABFSJAJWNKSGZRK2WNZ3KSKP2EWKMMBJ7HQSZ7VVOTTBT\",\"to\":\"CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID\",\"asset\":\"native\",\"amount\":\"2499999\",\"muxedId\":\"7\",\"ledger\":6447217},\"disposition\":\"QUARANTINED\",\"action\":\"HOLD_GOODS_OPERATOR_REVIEW_TOP_UP_OR_REFUND\",\"quarantine\":{\"expectedStroops\":\"2500000\",\"receivedStroops\":\"2499999\",\"deltaStroops\":\"-1\",\"shortfallStroops\":\"1\",\"excessStroops\":\"0\"}}"
      }
    ],
    "isError": false
  }
}
```

## 8. Request

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "tools/call",
  "params": {
    "name": "inclusion_proof",
    "arguments": {
      "credits": {
        "7": "5000000",
        "8": "3000000"
      },
      "customerId": 7
    }
  }
}
```

Response:

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"rootHash\":\"bdb3f25084f32a5891e2eedc6e5f5bf1af40f5fe03362917591cd1480a82efe5\",\"totalLiabilities\":\"8000000\",\"claim\":{\"id\":\"7\",\"balance\":\"5000000\",\"proof\":[{\"hash\":\"33f0e5a556e62650594f17c0de6ffd45b3138fd1dcb4e3327dc581b60ed95a4e\",\"sum\":\"3000000\",\"left\":false}]}}"
      }
    ],
    "isError": false
  }
}
```

## 9. Request

```json
{
  "jsonrpc": "2.0",
  "id": 8,
  "method": "tools/call",
  "params": {
    "name": "inclusion_proof",
    "arguments": {
      "claim": {
        "id": "7",
        "balance": "5000000",
        "proof": [
          {
            "hash": "33f0e5a556e62650594f17c0de6ffd45b3138fd1dcb4e3327dc581b60ed95a4e",
            "sum": "3000000",
            "left": false
          }
        ]
      },
      "rootHash": "bdb3f25084f32a5891e2eedc6e5f5bf1af40f5fe03362917591cd1480a82efe5",
      "totalLiabilities": "8000000"
    }
  }
}
```

Response:

```json
{
  "jsonrpc": "2.0",
  "id": 8,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"verified\":true}"
      }
    ],
    "isError": false
  }
}
```

## 10. Request

```json
{
  "jsonrpc": "2.0",
  "id": 9,
  "method": "tools/call",
  "params": {
    "name": "solvency",
    "arguments": {
      "totalLiabilities": "201392800",
      "pooledBalance": "201393355"
    }
  }
}
```

Response:

```json
{
  "jsonrpc": "2.0",
  "id": 9,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"liabilities\":\"201392800\",\"pooled\":\"201393355\",\"surplus\":\"555\",\"solvent\":true}"
      }
    ],
    "isError": false
  }
}
```
