// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {AxionKeys, Intent, Ledger, Mandate, RejectCode} from "./AxionTypes.sol";
import {AxionResolver} from "./AxionResolver.sol";
import {IAxionOracle} from "./interfaces/IAxionOracle.sol";
import {IAxionPolicy} from "./interfaces/IAxionPolicy.sol";

/// @title AxionPolicy
/// @notice The agent policy: reads an agent's status and mandate from its ENS records and
/// decides whether an intent may execute. Stateless, ownerless and not upgradeable.
/// AxionAccount holds its address as an immutable and calls it with STATICCALL on every agent
/// trade, passing the agent's counters, which stay in the account's own storage.
/// @dev Its own contract so that the account logic fits in one deployment transaction
/// (EIP-7825 caps a transaction at 16,777,216 gas).
contract AxionPolicy is IAxionPolicy {
    bytes32 internal constant ACTIVE = keccak256("active");
    bytes32 internal constant REVOKED = keccak256("revoked");

    AxionResolver public immutable resolver;
    IAxionOracle public immutable oracle;

    error NoMandate(bytes32 agentNode);

    constructor(AxionResolver resolver_, IAxionOracle oracle_) {
        resolver = resolver_;
        oracle = oracle_;
    }

    /// @inheritdoc IAxionPolicy
    /// @dev The checks run in the order shared/src/policy.ts documents.
    function check(address account, Intent calldata intent, Ledger calldata l)
        external
        view
        returns (RejectCode code, bool buy)
    {
        bytes32 agentNode = intent.agentNode;
        bytes32 status = keccak256(resolver.data(agentNode, AxionKeys.STATUS));
        if (status != ACTIVE) return (status == REVOKED ? RejectCode.STATUS_REVOKED : RejectCode.STATUS_PAUSED, false);

        Mandate memory m = mandateOf(agentNode);
        if (block.timestamp >= m.expiresAt) return (RejectCode.MANDATE_EXPIRED, false);
        if (block.timestamp > intent.deadline) return (RejectCode.DEADLINE, false);

        buy = intent.tokenIn == m.baseToken && _listed(m.tokens, intent.tokenOut);
        bool sell = intent.tokenOut == m.baseToken && _listed(m.tokens, intent.tokenIn);
        if (!buy && !sell) return (RejectCode.TOKEN_NOT_ALLOWED, false);
        if (intent.poolId != m.poolId) return (RejectCode.POOL_NOT_ALLOWED, buy);
        if (intent.recipient != account) return (RejectCode.RECIPIENT_NOT_ACCOUNT, buy);

        if (m.maxActionsPerHour != 0 && l.actionsThisHour >= m.maxActionsPerHour) return (RejectCode.RATE_LIMIT, buy);
        if (buy) {
            if (l.spentToday > m.dailyCap || intent.amountIn > m.dailyCap - l.spentToday) {
                return (RejectCode.DAILY_CAP, buy);
            }
            if (l.deployed > m.allocationCap || intent.amountIn > m.allocationCap - l.deployed) {
                return (RejectCode.ALLOCATION_CAP, buy);
            }
        }

        uint256 slip = m.maxSlippageBps >= 10_000 ? 10_000 : m.maxSlippageBps;
        uint256 floor = oracle.quote(intent.tokenIn, intent.tokenOut, intent.amountIn) * (10_000 - slip) / 10_000;
        if (intent.minAmountOut < floor) return (RejectCode.SLIPPAGE, buy);
        return (RejectCode.NONE, buy);
    }

    /// @notice The mandate in the agent's `axion.policy` record.
    function mandateOf(bytes32 agentNode) public view returns (Mandate memory) {
        bytes memory raw = resolver.data(agentNode, AxionKeys.POLICY);
        if (raw.length == 0) revert NoMandate(agentNode);
        return abi.decode(raw, (Mandate));
    }

    function _listed(address[] memory tokens, address token) internal pure returns (bool) {
        for (uint256 i; i < tokens.length; ++i) {
            if (tokens[i] == token) return true;
        }
        return false;
    }
}
