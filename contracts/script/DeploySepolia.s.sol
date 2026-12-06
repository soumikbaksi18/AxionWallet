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
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

import {AxionAccount} from "../src/AxionAccount.sol";
import {AxionFactory} from "../src/AxionFactory.sol";
import {AxionPolicy} from "../src/AxionPolicy.sol";
import {AxionRegistry} from "../src/AxionRegistry.sol";
import {AxionResolver} from "../src/AxionResolver.sol";
import {SlhDsaVerifier} from "../src/SlhDsaVerifier.sol";
import {IAxionOracle} from "../src/interfaces/IAxionOracle.sol";
import {ISlhDsaVerifier} from "../src/interfaces/ISlhDsaVerifier.sol";
import {FeedOracle} from "../src/oracles/FeedOracle.sol";

interface ILiquidityRouter {
    function modifyLiquidity(PoolKey memory key, ModifyLiquidityParams memory params, bytes memory hookData)
        external
        payable
        returns (BalanceDelta);
}

/// @notice The whole demo stack on a public test network (Sepolia), on Uniswap's own v4
/// PoolManager. In order: SLH-DSA verifier, name registry, resolver, mintable test USDC and
/// WETH, the feed oracle, agent policy, account implementation, factory, the root name handed
/// to the factory, then a USDC/WETH pool with liquidity. Writes every address to
/// deployments/sepolia.json (deployments/<chainId>.json on other chains), which the backend
/// reads and serves to the frontend.
///
/// Required env:
///   POOL_MANAGER   Uniswap v4 PoolManager (developers.uniswap.org → v4 → Deployments)
///   RELAYER        the backend relayer's address: it feeds the oracle and nothing else
/// Optional env:
///   ROOT_NAME          default "axion.eth" (the name registered in ENS, see contracts/README.md)
///   LP_ROUTER          Uniswap's PoolModifyLiquidityTest; deployed from v4-core if unset
///   SWAP_ROUTER        Uniswap's PoolSwapTest; deployed from v4-core if unset
///   ETH_PRICE_CENTS    starting pool price, default 300000 ($3,000); the keeper re-pegs it
///   LIQUIDITY_USD      USD value of each side of the pool, default 250000
///   ORACLE_MAX_AGE     seconds, default 3600
/// To resume after a failed run, set the address of each contract that already has code:
///   SLH_DSA_VERIFIER, REGISTRY, RESOLVER, USDC, WETH, ORACLE, POLICY, IMPLEMENTATION, FACTORY
///
/// Sepolia prices contract code at about 1,540 gas per byte (Glamsterdam), which forge's local
/// simulation does not model. Always pass --skip-simulation --slow, so every gas limit comes
/// from the node:
///
///   forge script script/DeploySepolia.s.sol --rpc-url $SEPOLIA_RPC_URL --account <keystore> \
///     --broadcast --skip-simulation --slow
///
/// Then run script/CheckDeployment.s.sol: a creation that ran out of gas leaves no code.
contract DeploySepolia is Script {
    using StateLibrary for IPoolManager;

    string internal constant V4 = "node_modules/@uniswap/v4-core/out/";
    uint24 internal constant FEE = 3000;
    int24 internal constant TICK_SPACING = 60;

    IPoolManager internal manager;
    address internal lpRouter;
    address internal swapRouter;
    address internal relayer;
    /// @dev The account that signs the broadcast. With --account, `msg.sender` inside the script
    /// is forge's default sender, not the keystore's address, so it is read from the VM.
    address internal deployer;
    string internal rootName;
    bytes32 internal rootNode;

    ISlhDsaVerifier internal verifier;
    AxionRegistry internal registry;
    AxionResolver internal resolver;
    MockERC20 internal usdc;
    MockERC20 internal weth;
    FeedOracle internal oracle;
    AxionPolicy internal policy;
    AxionAccount internal implementation;
    AxionFactory internal factory;
    PoolKey internal key;

    function run() external {
        manager = IPoolManager(vm.envAddress("POOL_MANAGER"));
        require(address(manager).code.length != 0, "POOL_MANAGER has no code on this chain");
        relayer = vm.envAddress("RELAYER");
        rootName = vm.envOr("ROOT_NAME", string("axion.eth"));
        rootNode = namehash(rootName);
        uint256 ethCents = vm.envOr("ETH_PRICE_CENTS", uint256(300_000));
        uint256 startBlock = block.number;

        vm.startBroadcast();
        (, deployer,) = vm.readCallers();
        _axion();
        _routers();
        _pool(ethCents, vm.envOr("LIQUIDITY_USD", uint256(250_000)));
        vm.stopBroadcast();

        string memory path = string.concat(
            "deployments/", block.chainid == 11_155_111 ? "sepolia" : vm.toString(block.chainid), ".json"
        );
        vm.writeJson(_json(startBlock), path);
        console2.log("root name       ", rootName);
        console2.log("verifier        ", address(verifier));
        console2.log("registry        ", address(registry));
        console2.log("resolver        ", address(resolver));
        console2.log("usdc            ", address(usdc));
        console2.log("weth            ", address(weth));
        console2.log("oracle          ", address(oracle));
        console2.log("policy          ", address(policy));
        console2.log("implementation  ", address(implementation));
        console2.log("factory         ", address(factory));
        console2.log("lpRouter        ", lpRouter);
        console2.log("swapRouter      ", swapRouter);
        console2.log("written         ", path);
    }

    function _axion() internal {
        verifier = ISlhDsaVerifier(_existing("SLH_DSA_VERIFIER"));
        if (address(verifier) == address(0)) verifier = new SlhDsaVerifier();

        registry = AxionRegistry(_existing("REGISTRY"));
        if (address(registry) == address(0)) registry = new AxionRegistry();

        resolver = AxionResolver(_existing("RESOLVER"));
        if (address(resolver) == address(0)) resolver = new AxionResolver(registry);

        usdc = MockERC20(_existing("USDC"));
        if (address(usdc) == address(0)) usdc = new MockERC20("USD Coin (Axion test)", "USDC", 6);
        weth = MockERC20(_existing("WETH"));
        if (address(weth) == address(0)) weth = new MockERC20("Wrapped Ether (Axion test)", "WETH", 18);

        oracle = FeedOracle(_existing("ORACLE"));
        if (address(oracle) == address(0)) {
            address[] memory tokens = new address[](2);
            uint8[] memory dec = new uint8[](2);
            (tokens[0], dec[0]) = (address(usdc), 6);
            (tokens[1], dec[1]) = (address(weth), 18);
            oracle = new FeedOracle(relayer, vm.envOr("ORACLE_MAX_AGE", uint256(3600)), tokens, dec);
        }

        policy = AxionPolicy(_existing("POLICY"));
        if (address(policy) == address(0)) policy = new AxionPolicy(resolver, IAxionOracle(address(oracle)));

        implementation = AxionAccount(payable(_existing("IMPLEMENTATION")));
        if (address(implementation) == address(0)) {
            implementation = new AxionAccount(manager, registry, resolver, policy, verifier);
        }

        factory = AxionFactory(_existing("FACTORY"));
        if (address(factory) == address(0)) {
            factory = new AxionFactory(address(implementation), registry, address(resolver), rootNode);
        }

        // The factory owns the root name from here on; the deployer keeps no power over names.
        if (registry.rootNode() == bytes32(0)) registry.bootstrap(rootNode, address(factory));
    }

    function _routers() internal {
        lpRouter = _existing("LP_ROUTER");
        if (lpRouter == address(0)) {
            lpRouter = deployCode(
                string.concat(V4, "PoolModifyLiquidityTest.sol/PoolModifyLiquidityTest.json"), abi.encode(manager)
            );
        }
        swapRouter = _existing("SWAP_ROUTER");
        if (swapRouter == address(0)) {
            swapRouter = deployCode(string.concat(V4, "PoolSwapTest.sol/PoolSwapTest.json"), abi.encode(manager));
        }
    }

    /// @dev Full-range liquidity worth `usdEachSide` on each side, so a demo trade moves the price little.
    function _pool(uint256 ethCents, uint256 usdEachSide) internal {
        bool usdcFirst = address(usdc) < address(weth);
        key = usdcFirst
            ? PoolKey(Currency.wrap(address(usdc)), Currency.wrap(address(weth)), FEE, TICK_SPACING, IHooks(address(0)))
            : PoolKey(Currency.wrap(address(weth)), Currency.wrap(address(usdc)), FEE, TICK_SPACING, IHooks(address(0)));
        PoolId id = PoolId.wrap(keccak256(abi.encode(key)));
        uint256 usdcPerWeth = ethCents * 1e4; // raw USDC units per 1e18 raw WETH

        (uint160 sqrtNow,,,) = manager.getSlot0(id);
        if (sqrtNow == 0) {
            // sqrtPriceX96 = sqrt(currency1 / currency0 * 2^192), in raw units
            uint160 sqrtPrice = usdcFirst
                ? uint160(Math.sqrt(Math.mulDiv(1e18, 2 ** 192, usdcPerWeth)))
                : uint160(Math.sqrt(Math.mulDiv(usdcPerWeth, 2 ** 192, 1e18)));
            manager.initialize(key, sqrtPrice);
        }
        if (manager.getLiquidity(id) != 0) return;

        uint256 usdcIn = usdEachSide * 1e6;
        uint256 wethIn = Math.mulDiv(usdcIn, 1e18, usdcPerWeth);
        // Twice what the position needs: rounding and a price that moved must not strand the call.
        usdc.mint(deployer, usdcIn * 2);
        weth.mint(deployer, wethIn * 2);
        usdc.approve(lpRouter, type(uint256).max);
        weth.approve(lpRouter, type(uint256).max);
        uint256 liquidity = Math.sqrt(usdcIn * wethIn); // L = sqrt(x * y)
        ILiquidityRouter(lpRouter).modifyLiquidity(
            key,
            ModifyLiquidityParams(
                TickMath.minUsableTick(TICK_SPACING), TickMath.maxUsableTick(TICK_SPACING), int256(liquidity), 0
            ),
            ""
        );
    }

    function _json(uint256 startBlock) internal returns (string memory) {
        string memory o = "deployment";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "startBlock", startBlock);
        vm.serializeAddress(o, "poolManager", address(manager));
        vm.serializeAddress(o, "lpRouter", lpRouter);
        vm.serializeAddress(o, "swapRouter", swapRouter);
        vm.serializeAddress(o, "usdc", address(usdc));
        vm.serializeAddress(o, "weth", address(weth));
        vm.serializeAddress(o, "oracle", address(oracle));
        vm.serializeString(o, "oracleKind", "feed");
        vm.serializeAddress(o, "ens", address(registry));
        vm.serializeString(o, "rootName", rootName);
        vm.serializeBytes32(o, "rootNode", rootNode);
        vm.serializeAddress(o, "resolver", address(resolver));
        vm.serializeAddress(o, "verifier", address(verifier));
        vm.serializeAddress(o, "policy", address(policy));
        vm.serializeAddress(o, "implementation", address(implementation));
        vm.serializeAddress(o, "factory", address(factory));
        vm.serializeAddress(o, "relayer", relayer);
        vm.serializeBool(o, "mintableTokens", true);
        vm.serializeAddress(o, "currency0", Currency.unwrap(key.currency0));
        vm.serializeAddress(o, "currency1", Currency.unwrap(key.currency1));
        vm.serializeUint(o, "fee", key.fee);
        vm.serializeInt(o, "tickSpacing", key.tickSpacing);
        vm.serializeAddress(o, "hooks", address(key.hooks));
        return vm.serializeBytes32(o, "poolId", keccak256(abi.encode(key)));
    }

    /// @dev The address in env `name` when it is set and has code; otherwise zero (deploy it).
    function _existing(string memory name) internal view returns (address a) {
        a = vm.envOr(name, address(0));
        if (a != address(0)) require(a.code.length != 0, string.concat(name, " has no code on this chain"));
    }

    /// @notice ENS namehash of a dotted, already normalised name such as "axion.eth".
    function namehash(string memory name) public pure returns (bytes32 node) {
        bytes memory b = bytes(name);
        uint256 end = b.length;
        for (uint256 i = b.length; i > 0; --i) {
            if (b[i - 1] == ".") {
                node = keccak256(abi.encodePacked(node, _labelhash(b, i, end)));
                end = i - 1;
            }
        }
        node = keccak256(abi.encodePacked(node, _labelhash(b, 0, end)));
    }

    function _labelhash(bytes memory b, uint256 from, uint256 to) private pure returns (bytes32 h) {
        require(to > from, "empty label in ROOT_NAME");
        assembly ("memory-safe") {
            h := keccak256(add(add(b, 32), from), sub(to, from))
        }
    }
}
