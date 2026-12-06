// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

import {AxionAgentHook, IScoreStanding} from "../src/AxionAgentHook.sol";
import {AxionResolver} from "../src/AxionResolver.sol";
import {IENS} from "../src/interfaces/IENS.sol";
import {IAccountFactory, IValidationRegistry, ScoreBond} from "../src/ScoreBond.sol";

interface ILiquidityRouter {
    function modifyLiquidity(PoolKey memory key, ModifyLiquidityParams memory params, bytes memory hookData)
        external
        payable
        returns (BalanceDelta);
}

/// @notice Phase 6 on top of an existing deployment: AxionAgentHook, ScoreBond, and a new
/// USDC/WETH pool with a dynamic fee set by the hook. It also makes ScoreBond the only writer
/// of `axion.score`, which uses up the deployer's last right over the resolver.
///
///   COMMITTEE=0x..,0x..,0x..,0x..,0x.. forge script script/DeployPhase6.s.sol \
///     --rpc-url $SEPOLIA_RPC_URL --account deployer --broadcast --skip-simulation --slow
///
/// Env: COMMITTEE (required, comma-separated Axion account addresses; they need not be deployed
/// yet, but only a deployed Axion account can vote). Optional: THRESHOLD (3), BOND_USD (25),
/// WINDOW (3600 s), MAX_AGE (604800 s), VALIDATION_REGISTRY (the ERC-8004 registry on Sepolia;
/// zero elsewhere), LIQUIDITY_USD (250000), DEPLOYMENT (deployments/sepolia.json).
///
/// The hook stores ScoreBond's address and ScoreBond stores the hook's pool, so neither can be
/// deployed first in the usual way. ScoreBond's address is fixed by the deployer's nonce, so the
/// script predicts it, mines a hook address for it, deploys the hook, then deploys ScoreBond at
/// the predicted address. If it stops half-way, run it again: it starts over with a new hook.
contract DeployPhase6 is Script {
    using StateLibrary for IPoolManager;

    int24 internal constant TICK_SPACING = 60;
    /// @dev Only BEFORE_SWAP (1 << 7) of the 14 hook-permission bits.
    uint160 internal constant HOOK_FLAGS = 1 << 7;
    uint160 internal constant HOOK_MASK = (1 << 14) - 1;
    address internal constant SEPOLIA_VALIDATION_REGISTRY = 0x8004Cb1BF31DAf7788923b405b754f57acEB4272;

    string internal json;
    IPoolManager internal manager;
    address internal usdc;
    address internal weth;
    address internal deployer;
    AxionAgentHook internal hook;
    ScoreBond internal scoreBond;
    PoolKey internal key;

    function run() external {
        string memory path = vm.envOr("DEPLOYMENT", string("deployments/sepolia.json"));
        json = vm.readFile(path);
        require(vm.parseJsonUint(json, ".chainId") == block.chainid, "deployment file is for another chain");
        manager = IPoolManager(_addr("poolManager"));
        usdc = _addr("usdc");
        weth = _addr("weth");
        AxionResolver resolver = AxionResolver(_addr("resolver"));
        require(resolver.scoreWriter() == address(0), "the score writer is already set: Phase 6 was deployed");
        address[] memory committee = vm.envAddress("COMMITTEE", ",");
        PoolId oldPool = PoolId.wrap(vm.parseJsonBytes32(json, ".poolId"));
        (uint160 sqrtPrice,,,) = manager.getSlot0(oldPool);
        require(sqrtPrice != 0, "the current pool has no price");

        vm.startBroadcast();
        (, deployer,) = vm.readCallers();

        // 1. The hook, at a mined address, bound to the address ScoreBond is about to get.
        address predicted = vm.computeCreateAddress(deployer, vm.getNonce(deployer) + 1);
        bytes memory args = abi.encode(address(manager), IScoreStanding(predicted));
        bytes32 salt = _mine(keccak256(abi.encodePacked(type(AxionAgentHook).creationCode, args)));
        hook = new AxionAgentHook{salt: salt}(address(manager), IScoreStanding(predicted));
        require(uint160(address(hook)) & HOOK_MASK == HOOK_FLAGS, "hook address has the wrong flags");

        // 2. ScoreBond, which must land on the predicted address.
        key = usdc < weth
            ? PoolKey(
                Currency.wrap(usdc), Currency.wrap(weth), LPFeeLibrary.DYNAMIC_FEE_FLAG, TICK_SPACING, IHooks(address(hook))
            )
            : PoolKey(
                Currency.wrap(weth), Currency.wrap(usdc), LPFeeLibrary.DYNAMIC_FEE_FLAG, TICK_SPACING, IHooks(address(hook))
            );
        scoreBond = new ScoreBond(
            IAccountFactory(_addr("factory")),
            IENS(_addr("ens")),
            resolver,
            manager,
            key,
            usdc,
            vm.envOr("BOND_USD", uint256(25)) * 1e6,
            vm.envOr("WINDOW", uint256(1 hours)),
            vm.envOr("MAX_AGE", uint256(7 days)),
            committee,
            // forge-lint: disable-next-line(unsafe-typecast)
            uint8(vm.envOr("THRESHOLD", uint256(3))),
            IValidationRegistry(
                vm.envOr("VALIDATION_REGISTRY", block.chainid == 11_155_111 ? SEPOLIA_VALIDATION_REGISTRY : address(0))
            )
        );
        require(address(scoreBond) == predicted, "ScoreBond is not at the address the hook expects: run again");

        // 3. From here only ScoreBond can write axion.score, and nobody can change that.
        resolver.setScoreWriter(address(scoreBond));

        // 4. The new pool, at the old pool's price, with the same depth.
        manager.initialize(key, sqrtPrice);
        _liquidity(sqrtPrice, vm.envOr("LIQUIDITY_USD", uint256(250_000)));
        vm.stopBroadcast();

        vm.writeJson(_json(oldPool), path);
        console2.log("hook        ", address(hook));
        console2.log("scoreBond   ", address(scoreBond));
        console2.log("pool id     ", vm.toString(keccak256(abi.encode(key))));
        console2.log("written     ", path);
    }

    function _mine(bytes32 initCodeHash) internal pure returns (bytes32 salt) {
        for (uint256 i;; ++i) {
            salt = bytes32(i);
            if (uint160(vm.computeCreate2Address(salt, initCodeHash, CREATE2_FACTORY)) & HOOK_MASK == HOOK_FLAGS) break;
        }
    }

    function _liquidity(uint160 sqrtPrice, uint256 usdEachSide) internal {
        address lpRouter = _addr("lpRouter");
        // sqrtPriceX96^2 / 2^192 = currency1 per currency0, in raw units.
        uint256 priceX96 = Math.mulDiv(sqrtPrice, sqrtPrice, 2 ** 96);
        uint256 usdcIn = usdEachSide * 1e6;
        uint256 wethIn = usdc < weth ? Math.mulDiv(usdcIn, priceX96, 2 ** 96) : Math.mulDiv(usdcIn, 2 ** 96, priceX96);
        MockERC20(usdc).mint(deployer, usdcIn * 2);
        MockERC20(weth).mint(deployer, wethIn * 2);
        MockERC20(usdc).approve(lpRouter, type(uint256).max);
        MockERC20(weth).approve(lpRouter, type(uint256).max);
        ILiquidityRouter(lpRouter).modifyLiquidity(
            key,
            ModifyLiquidityParams(
                TickMath.minUsableTick(TICK_SPACING),
                TickMath.maxUsableTick(TICK_SPACING),
                int256(Math.sqrt(usdcIn * wethIn)),
                0
            ),
            ""
        );
    }

    /// @dev The old file with the pool replaced and the Phase 6 addresses added.
    function _json(PoolId oldPool) internal returns (string memory) {
        string memory o = "deployment";
        vm.serializeJson(o, json);
        vm.serializeBytes32(o, "legacyPoolId", PoolId.unwrap(oldPool));
        vm.serializeUint(o, "phase6Block", block.number);
        vm.serializeAddress(o, "hook", address(hook));
        vm.serializeAddress(o, "scoreBond", address(scoreBond));
        vm.serializeUint(o, "fee", key.fee);
        vm.serializeAddress(o, "hooks", address(key.hooks));
        return vm.serializeBytes32(o, "poolId", keccak256(abi.encode(key)));
    }

    function _addr(string memory name) internal view returns (address) {
        return vm.parseJsonAddress(json, string.concat(".", name));
    }
}
