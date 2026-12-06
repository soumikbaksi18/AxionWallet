// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";

interface IScoreStanding {
    function feeTier(address account) external view returns (uint8 tier, bool scored);
}

/// @title AxionAgentHook
/// @notice A Uniswap v4 hook that prices each swap by the swapper's audited track record.
/// The pool has a dynamic fee, and `beforeSwap` sets it from ScoreBond: an account whose agent
/// holds a final score in a good tier pays less; everyone else pays the base fee.
/// @dev `sender` is whoever called `PoolManager.swap`. An AxionAccount calls it directly from its
/// own unlock callback, so `sender` is the account itself and cannot be faked; `hookData` is
/// ignored. The hook reads one cached slot in ScoreBond and never touches ENS.
/// Its address must have only the BEFORE_SWAP bit set in the low 14 bits (v4 hook flags).
/// No owner, no admin, no storage.
contract AxionAgentHook {
    uint24 public constant FEE_HIGH = 500; // 0.05%, tier 2
    uint24 public constant FEE_FAIR = 1500; // 0.15%, tier 1
    /// @notice 0.30%: no score, an expired score, tier 0, or a swapper that is not an Axion account.
    uint24 public constant FEE_BASE = 3000;

    address public immutable poolManager;
    IScoreStanding public immutable scoreBond;

    error NotPoolManager();

    constructor(address poolManager_, IScoreStanding scoreBond_) {
        poolManager = poolManager_;
        scoreBond = scoreBond_;
    }

    function beforeSwap(address sender, PoolKey calldata, SwapParams calldata, bytes calldata)
        external
        view
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        if (msg.sender != poolManager) revert NotPoolManager();
        return (
            IHooks.beforeSwap.selector,
            BeforeSwapDeltaLibrary.ZERO_DELTA,
            feeFor(sender) | LPFeeLibrary.OVERRIDE_FEE_FLAG
        );
    }

    /// @notice The LP fee `account` pays right now, in hundredths of a bip.
    function feeFor(address account) public view returns (uint24) {
        (uint8 tier, bool scored) = scoreBond.feeTier(account);
        if (!scored) return FEE_BASE;
        return tier >= 2 ? FEE_HIGH : tier == 1 ? FEE_FAIR : FEE_BASE;
    }
}
