// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Mirrors shared/src/intent.ts. Field order is part of the EIP-712 type.
struct Intent {
    bytes32 agentNode; // ENS namehash of the signing agent; 0 when the owner signs
    address tokenIn;
    address tokenOut;
    uint256 amountIn;
    uint256 minAmountOut;
    bytes32 poolId;
    address recipient;
    uint64 deadline;
    uint64 nonce;
    bytes32 rationaleHash;
}

/// @notice Mirrors shared/src/mandate.ts. Stored ABI-encoded in the agent's `axion.policy` record.
struct Mandate {
    address baseToken;
    address[] tokens;
    bytes32 poolId;
    uint256 dailyCap;
    uint256 allocationCap;
    uint16 maxSlippageBps;
    uint64 expiresAt;
    uint16 maxActionsPerHour;
}

struct Call {
    address target;
    uint256 value;
    bytes data;
}

/// @notice Per-agent counters behind the daily cap, allocation cap and rate limit.
struct Ledger {
    uint64 day; // block.timestamp / 1 days
    uint64 hour; // block.timestamp / 1 hours
    uint32 actionsThisHour;
    uint128 spentToday; // base token spent on buys today
    uint128 deployed; // base token currently out in other tokens
}

/// @notice Same order as REJECT_CODES in shared/src/policy.ts (id = index + 1). Append only.
enum RejectCode {
    NONE,
    STATUS_PAUSED,
    STATUS_REVOKED,
    MANDATE_EXPIRED,
    DEADLINE,
    TOKEN_NOT_ALLOWED,
    POOL_NOT_ALLOWED,
    RECIPIENT_NOT_ACCOUNT,
    RATE_LIMIT,
    DAILY_CAP,
    ALLOCATION_CAP,
    SLIPPAGE
}

/// @notice ENS text record keys (shared/src/ens.ts).
library AxionKeys {
    string internal constant PQ_KEY = "axion.pqkey";
    string internal constant POLICY = "axion.policy";
    string internal constant STATUS = "axion.status";
    string internal constant MODEL = "axion.model";
    string internal constant LAST_ACTION = "axion.lastAction";
    string internal constant SCORE = "axion.score";
}
