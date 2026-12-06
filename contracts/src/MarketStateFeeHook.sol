// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

interface IReferenceTick {
    /// @dev Tick of currency1/currency0 in raw token units. The oracle is trusted to supply this pair.
    function referenceTick(PoolId pool) external view returns (int24 tick, uint64 updatedAt);
}

/// @notice Experimental fee-only hook. Its address must carry only v4's BEFORE_SWAP permission.
contract MarketStateFeeHook {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    uint24 public constant BASE_FEE = 3000;
    uint24 public constant MIN_FEE = 500;
    uint24 public constant MAX_FEE = 8000;

    IPoolManager public immutable manager;
    IReferenceTick public immutable oracle;
    uint64 public immutable maxAge;
    uint128 public immutable thinLiquidity;

    error NotPoolManager();

    constructor(IPoolManager manager_, IReferenceTick oracle_, uint64 maxAge_, uint128 thinLiquidity_) {
        manager = manager_;
        oracle = oracle_;
        maxAge = maxAge_;
        thinLiquidity = thinLiquidity_;
    }

    function beforeSwap(address, PoolKey calldata key, SwapParams calldata params, bytes calldata)
        external
        view
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        if (msg.sender != address(manager)) revert NotPoolManager();
        return (
            IHooks.beforeSwap.selector,
            BeforeSwapDeltaLibrary.ZERO_DELTA,
            quoteFee(key, params.zeroForOne) | LPFeeLibrary.OVERRIDE_FEE_FLAG
        );
    }

    function quoteFee(PoolKey calldata key, bool zeroForOne) public view returns (uint24) {
        PoolId id = key.toId();
        // A capped read keeps a broken reference source from consuming the swap's gas budget.
        try oracle.referenceTick{gas: 35_000}(id) returns (int24 refTick, uint64 updatedAt) {
            if (
                updatedAt == 0 || updatedAt > block.timestamp || block.timestamp - updatedAt > maxAge
                    || refTick < TickMath.MIN_TICK || refTick > TickMath.MAX_TICK
            ) return BASE_FEE;

            (, int24 tick,,) = manager.getSlot0(id);
            int256 gap = int256(tick) - int256(refTick);
            // zeroForOne reduces the raw currency1/currency0 price.
            int256 directionalGap = zeroForOne ? -gap : gap;
            int256 slope = manager.getLiquidity(id) < thinLiquidity ? int256(20) : int256(10);
            int256 fee = int256(uint256(BASE_FEE)) + directionalGap * slope;
            if (fee < int256(uint256(MIN_FEE))) return MIN_FEE;
            if (fee > int256(uint256(MAX_FEE))) return MAX_FEE;
            return uint24(uint256(fee));
        } catch {
            return BASE_FEE;
        }
    }
}
