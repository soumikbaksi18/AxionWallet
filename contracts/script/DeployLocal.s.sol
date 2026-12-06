// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

import {AxionAccount} from "../src/AxionAccount.sol";
import {AxionFactory} from "../src/AxionFactory.sol";
import {SlhDsaVerifier} from "../src/SlhDsaVerifier.sol";
import {AxionPolicy} from "../src/AxionPolicy.sol";
import {AxionResolver} from "../src/AxionResolver.sol";
import {IAxionOracle} from "../src/interfaces/IAxionOracle.sol";
import {FeedOracle} from "../src/oracles/FeedOracle.sol";
import {TestENS} from "../test/utils/TestENS.sol";

interface ILiquidityRouter {
    function modifyLiquidity(PoolKey memory key, ModifyLiquidityParams memory params, bytes memory hookData)
        external
        payable
        returns (BalanceDelta);
}

/// @notice The whole stack on a local Anvil chain, for development and end-to-end tests:
/// Uniswap v4 (Uniswap's compiled PoolManager and test routers), mintable USDC and WETH, an
/// ENS registry with axion.eth owned by the factory, a FeedOracle, and a deep USDC/WETH pool.
/// Writes every address to deployments/<chainId>.json, which the backend reads.
///
///   anvil
///   forge script script/DeployLocal.s.sol --rpc-url http://127.0.0.1:8545 --broadcast \
///     --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
///
/// Env (optional): ETH_PRICE_CENTS (default 300000), FEEDER (default: the deployer),
/// ORACLE_MAX_AGE (default 3600 s).
contract DeployLocal is Script {
    string internal constant V4 = "node_modules/@uniswap/v4-core/out/";

    IPoolManager internal manager;
    address internal lpRouter;
    address internal swapRouter;
    MockERC20 internal usdc;
    MockERC20 internal weth;
    FeedOracle internal oracle;
    TestENS internal ens;
    bytes32 internal rootNode;
    AxionResolver internal resolver;
    SlhDsaVerifier internal verifier;
    AxionPolicy internal policy;
    AxionAccount internal implementation;
    AxionFactory internal factory;
    PoolKey internal key;

    function run() external {
        uint256 ethCents = vm.envOr("ETH_PRICE_CENTS", uint256(300_000));
        address feeder = vm.envOr("FEEDER", msg.sender);
        uint256 startBlock = block.number;

        vm.startBroadcast();
        manager =
            IPoolManager(deployCode(string.concat(V4, "PoolManager.sol/PoolManager.json"), abi.encode(msg.sender)));
        lpRouter = deployCode(
            string.concat(V4, "PoolModifyLiquidityTest.sol/PoolModifyLiquidityTest.json"), abi.encode(manager)
        );
        swapRouter = deployCode(string.concat(V4, "PoolSwapTest.sol/PoolSwapTest.json"), abi.encode(manager));

        usdc = new MockERC20("USD Coin", "USDC", 6);
        weth = new MockERC20("Wrapped Ether", "WETH", 18);
        oracle = _oracle(feeder, vm.envOr("ORACLE_MAX_AGE", uint256(3600)));
        if (feeder == msg.sender) _price(ethCents);

        _axion();
        _pool(ethCents);
        vm.stopBroadcast();

        string memory path = string.concat("deployments/", vm.toString(block.chainid), ".json");
        vm.writeJson(_json(startBlock), path);
        console2.log("factory  ", address(factory));
        console2.log("oracle   ", address(oracle));
        console2.log("written  ", path);
    }

    function _axion() internal {
        ens = new TestENS();
        bytes32 ethNode = ens.setSubnodeOwner(bytes32(0), keccak256("eth"), msg.sender);
        rootNode = keccak256(abi.encodePacked(ethNode, keccak256("axion")));
        resolver = new AxionResolver(ens);
        verifier = new SlhDsaVerifier();
        policy = new AxionPolicy(resolver, IAxionOracle(address(oracle)));
        implementation = new AxionAccount(manager, ens, resolver, policy, verifier);
        factory = new AxionFactory(address(implementation), ens, address(resolver), rootNode);
        ens.setSubnodeOwner(ethNode, keccak256("axion"), address(factory));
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
        vm.serializeAddress(o, "ens", address(ens));
        vm.serializeString(o, "rootName", "axion.eth");
        vm.serializeBytes32(o, "rootNode", rootNode);
        vm.serializeAddress(o, "resolver", address(resolver));
        vm.serializeAddress(o, "verifier", address(verifier));
        vm.serializeAddress(o, "policy", address(policy));
        vm.serializeAddress(o, "implementation", address(implementation));
        vm.serializeAddress(o, "factory", address(factory));
        vm.serializeBool(o, "mintableTokens", true);
        vm.serializeAddress(o, "currency0", Currency.unwrap(key.currency0));
        vm.serializeAddress(o, "currency1", Currency.unwrap(key.currency1));
        vm.serializeUint(o, "fee", key.fee);
        vm.serializeInt(o, "tickSpacing", key.tickSpacing);
        vm.serializeAddress(o, "hooks", address(key.hooks));
        return vm.serializeBytes32(o, "poolId", keccak256(abi.encode(key)));
    }

    function _oracle(address feeder, uint256 maxAge) internal returns (FeedOracle) {
        address[] memory tokens = new address[](2);
        uint8[] memory dec = new uint8[](2);
        (tokens[0], dec[0]) = (address(usdc), 6);
        (tokens[1], dec[1]) = (address(weth), 18);
        return new FeedOracle(feeder, maxAge, tokens, dec);
    }

    function _price(uint256 ethCents) internal {
        address[] memory tokens = new address[](2);
        uint256[] memory prices = new uint256[](2);
        (tokens[0], prices[0]) = (address(usdc), 1e18);
        (tokens[1], prices[1]) = (address(weth), ethCents * 1e16);
        oracle.setPrices(tokens, prices);
    }

    /// @dev Full-range liquidity worth about $500k at the starting price, so a demo trade moves it little.
    function _pool(uint256 ethCents) internal {
        bool usdcFirst = address(usdc) < address(weth);
        key = usdcFirst
            ? PoolKey(Currency.wrap(address(usdc)), Currency.wrap(address(weth)), 3000, 60, IHooks(address(0)))
            : PoolKey(Currency.wrap(address(weth)), Currency.wrap(address(usdc)), 3000, 60, IHooks(address(0)));
        uint256 usdcPerWeth = ethCents * 1e4; // raw USDC units per 1e18 raw WETH
        // sqrtPriceX96 = sqrt(currency1 / currency0 * 2^192), in raw units
        uint160 sqrtPrice = usdcFirst
            ? uint160(Math.sqrt(Math.mulDiv(1e18, 2 ** 192, usdcPerWeth)))
            : uint160(Math.sqrt(Math.mulDiv(usdcPerWeth, 2 ** 192, 1e18)));
        manager.initialize(key, sqrtPrice);

        usdc.mint(msg.sender, 1e30);
        weth.mint(msg.sender, 1e30);
        usdc.approve(lpRouter, type(uint256).max);
        weth.approve(lpRouter, type(uint256).max);
        // L = sqrt(x * y) for x USDC and y WETH; ~$250k each side.
        uint256 liquidity = Math.sqrt(250_000e6 * Math.mulDiv(250_000e6, 1e18, usdcPerWeth));
        ILiquidityRouter(lpRouter).modifyLiquidity(
            key, ModifyLiquidityParams(TickMath.minUsableTick(60), TickMath.maxUsableTick(60), int256(liquidity), 0), ""
        );
    }
}
