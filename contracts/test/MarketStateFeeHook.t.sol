// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {AxionFixture} from "./utils/AxionFixture.sol";
import {ISwapRouter} from "./ScoreBondHook.t.sol";
import {IReferenceTick, MarketStateFeeHook} from "../src/MarketStateFeeHook.sol";

contract ReplayReference is IReferenceTick {
    int24 internal tick;
    uint64 internal at;

    function set(int24 value, uint64 updatedAt) external {
        tick = value;
        at = updatedAt;
    }

    function referenceTick(PoolId) external view returns (int24, uint64) {
        return (tick, at);
    }
}

contract MarketStateFeeHookTest is AxionFixture {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for *;
    bytes32 internal constant SWAP_TOPIC =
        keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)");
    MarketStateFeeHook internal hook = MarketStateFeeHook(address(uint160(0x5A17 << 140) | uint160(0x0080)));
    PoolKey internal dynamicPool;
    ReplayReference internal refFeed;
    ISwapRouter internal router;
    int24 internal initialTick;

    function setUp() public override {
        super.setUp();
        refFeed = new ReplayReference();
        deployCodeTo(
            "MarketStateFeeHook.sol:MarketStateFeeHook",
            abi.encode(manager, refFeed, uint64(60), uint128(6e15)),
            address(hook)
        );
        (uint160 sqrtPrice, int24 tick,,) = manager.getSlot0(key.toId());
        initialTick = tick;
        dynamicPool = PoolKey(key.currency0, key.currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, 60, IHooks(address(hook)));
        manager.initialize(dynamicPool, sqrtPrice);
        lpRouter.modifyLiquidity(
            dynamicPool, ModifyLiquidityParams(TickMath.minUsableTick(60), TickMath.maxUsableTick(60), 5e15, 0), ""
        );
        router = ISwapRouter(deployCode(string.concat(V4, "PoolSwapTest.sol/PoolSwapTest.json"), abi.encode(manager)));
        usdc.approve(address(router), type(uint256).max);
        weth.approve(address(router), type(uint256).max);
    }

    function test_feeBoundsAndStaleFallback() public {
        refFeed.set(initialTick - 400, uint64(block.timestamp));
        assertEq(hook.quoteFee(dynamicPool, true), 500);
        assertEq(hook.quoteFee(dynamicPool, false), 8000);
        vm.warp(block.timestamp + 61);
        assertEq(hook.quoteFee(dynamicPool, true), 3000);
        assertEq(hook.quoteFee(dynamicPool, false), 3000);
        vm.expectRevert(MarketStateFeeHook.NotPoolManager.selector);
        hook.beforeSwap(address(this), dynamicPool, SwapParams(true, -1, 1), "");
    }

    function test_fixedAndDynamicReplay() public {
        refFeed.set(initialTick, uint64(block.timestamp));
        assertEq(_step(key, true, "fixed ordinary"), 3000);
        assertEq(_step(dynamicPool, true, "dynamic ordinary"), 3000);
        refFeed.set(initialTick - 400, uint64(block.timestamp));
        assertEq(_step(key, true, "fixed toward reference"), 3000);
        assertEq(_step(dynamicPool, true, "dynamic toward reference"), 500);
        assertEq(_step(key, false, "fixed away from reference"), 3000);
        assertEq(_step(dynamicPool, false, "dynamic away from reference"), 8000);
    }

    function _step(PoolKey memory pool, bool zeroForOne, string memory label) private returns (uint24) {
        bool usdIn = Currency.unwrap(zeroForOne ? pool.currency0 : pool.currency1) == address(usdc);
        int256 amount = usdIn ? int256(25e6) : int256(0.008e18);
        uint160 limit = zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        vm.recordLogs();
        uint256 startGas = gasleft();
        router.swap(pool, SwapParams(zeroForOne, -amount, limit), ISwapRouter.TestSettings(false, false), "");
        uint256 gas = startGas - gasleft();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter != address(manager) || logs[i].topics[0] != SWAP_TOPIC) continue;
            (int128 amount0, int128 amount1,,, int24 tick, uint24 fee) =
                abi.decode(logs[i].data, (int128, int128, uint160, uint128, int24, uint24));
            emit log_named_string("scenario", label);
            emit log_named_uint("fee pips", fee);
            emit log_named_int("raw amount0", amount0);
            emit log_named_int("raw amount1", amount1);
            emit log_named_int("final tick", tick);
            emit log_named_uint("call gas", gas);
            return fee;
        }
        revert("no swap");
    }
}
