// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

import {AxionAccount} from "../../src/AxionAccount.sol";
import {AxionFactory} from "../../src/AxionFactory.sol";
import {SlhDsaVerifier} from "../../src/SlhDsaVerifier.sol";
import {AxionPolicy} from "../../src/AxionPolicy.sol";
import {AxionResolver} from "../../src/AxionResolver.sol";
import {AxionKeys, Call, Intent, Mandate} from "../../src/AxionTypes.sol";
import {IAxionOracle} from "../../src/interfaces/IAxionOracle.sol";
import {MockOracle} from "./MockOracle.sol";
import {PqTest} from "./PqTest.sol";
import {TestENS} from "./TestENS.sol";

interface ILiquidityRouter {
    function modifyLiquidity(PoolKey memory key, ModifyLiquidityParams memory params, bytes memory hookData)
        external
        payable
        returns (BalanceDelta);
}

/// @notice Uniswap v4 (Uniswap's own compiled PoolManager), a USDC/WETH pool at ~$3,000,
/// ENS with axion.eth owned by the factory, and alice.axion.eth with agent trader.alice.axion.eth.
abstract contract AxionFixture is PqTest {
    uint256 internal constant START = 1_800_000_000;
    string internal constant V4 = "node_modules/@uniswap/v4-core/out/";

    IPoolManager internal manager;
    ILiquidityRouter internal lpRouter;
    MockERC20 internal usdc;
    MockERC20 internal weth;
    MockOracle internal oracle;
    TestENS internal ens;
    AxionResolver internal resolver;
    AxionPolicy internal policy;
    AxionAccount internal implementation;
    AxionFactory internal factory;
    AxionAccount internal account;

    PoolKey internal key;
    bytes32 internal poolId;
    bytes32 internal rootNode;
    bytes32 internal aliceNode;
    bytes32 internal agentNode;

    PqKey internal owner;
    PqKey internal agent;

    function setUp() public virtual {
        vm.warp(START);
        manager =
            IPoolManager(deployCode(string.concat(V4, "PoolManager.sol/PoolManager.json"), abi.encode(address(this))));
        lpRouter = ILiquidityRouter(
            deployCode(
                string.concat(V4, "PoolModifyLiquidityTest.sol/PoolModifyLiquidityTest.json"), abi.encode(manager)
            )
        );

        usdc = new MockERC20("USD Coin", "USDC", 6);
        weth = new MockERC20("Wrapped Ether", "WETH", 18);
        oracle = new MockOracle();
        oracle.set(address(usdc), 1e18, 6);
        oracle.set(address(weth), 3000e18, 18);
        _createPool();

        ens = new TestENS();
        bytes32 ethNode = ens.setSubnodeOwner(bytes32(0), keccak256("eth"), address(this));
        rootNode = keccak256(abi.encodePacked(ethNode, keccak256("axion")));
        resolver = new AxionResolver(ens);
        policy = new AxionPolicy(resolver, IAxionOracle(address(oracle)));
        implementation = new AxionAccount(manager, ens, resolver, policy, new SlhDsaVerifier());
        factory = new AxionFactory(address(implementation), ens, address(resolver), rootNode);
        ens.setSubnodeOwner(ethNode, keccak256("axion"), address(factory));

        owner = pqKey(1);
        agent = pqKey(2);
        account = AxionAccount(payable(factory.createAccount(owner.publicKey, "alice")));
        aliceNode = keccak256(abi.encodePacked(rootNode, keccak256("alice")));
        agentNode = keccak256(abi.encodePacked(aliceNode, keccak256("trader")));

        usdc.mint(address(account), 10_000e6);
        weth.mint(address(account), 2e18);
        _setUpAgent(defaultMandate());
    }

    function _createPool() internal {
        (address a, address b) =
            address(usdc) < address(weth) ? (address(usdc), address(weth)) : (address(weth), address(usdc));
        key = PoolKey(Currency.wrap(a), Currency.wrap(b), 3000, 60, IHooks(address(0)));
        poolId = keccak256(abi.encode(key));
        // price = currency1 per currency0, in raw units, at 3,000 USDC per WETH
        uint160 sqrtPrice = a == address(usdc)
            ? uint160(Math.sqrt(Math.mulDiv(1e18, 2 ** 192, 3000e6)))
            : uint160(Math.sqrt(Math.mulDiv(3000e6, 2 ** 192, 1e18)));
        manager.initialize(key, sqrtPrice);

        usdc.mint(address(this), 1e30);
        weth.mint(address(this), 1e30);
        usdc.approve(address(lpRouter), type(uint256).max);
        weth.approve(address(lpRouter), type(uint256).max);
        lpRouter.modifyLiquidity(
            key, ModifyLiquidityParams(TickMath.minUsableTick(60), TickMath.maxUsableTick(60), 5e15, 0), ""
        );
    }

    function defaultMandate() internal view returns (Mandate memory m) {
        address[] memory tokens = new address[](1);
        tokens[0] = address(weth);
        m = Mandate({
            baseToken: address(usdc),
            tokens: tokens,
            poolId: poolId,
            dailyCap: 50e6,
            allocationCap: 250e6,
            maxSlippageBps: 100,
            expiresAt: uint64(block.timestamp + 7 days),
            maxActionsPerHour: 6
        });
    }

    /// @notice The owner creates trader.alice.axion.eth and writes its key, mandate, status and model.
    function _setUpAgent(Mandate memory m) internal {
        Call[] memory calls = new Call[](5);
        calls[0] = Call(
            address(ens),
            0,
            abi.encodeCall(
                ens.setSubnodeRecord, (aliceNode, keccak256("trader"), address(account), address(resolver), 0)
            )
        );
        calls[1] = Call(
            address(resolver),
            0,
            abi.encodeCall(resolver.setData, (agentNode, AxionKeys.PQ_KEY, abi.encodePacked(agent.publicKey)))
        );
        calls[2] =
            Call(address(resolver), 0, abi.encodeCall(resolver.setData, (agentNode, AxionKeys.POLICY, abi.encode(m))));
        calls[3] = Call(address(resolver), 0, abi.encodeCall(resolver.setText, (agentNode, AxionKeys.STATUS, "active")));
        calls[4] = Call(
            address(resolver),
            0,
            abi.encodeCall(resolver.setText, (agentNode, AxionKeys.MODEL, "deepseek:deepseek-chat"))
        );
        ownerCalls(calls);
    }

    function ownerCalls(Call[] memory calls) internal {
        uint64 nonce = account.nonces(bytes32(0));
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 digest = account.ownerCallsDigest(calls, nonce, deadline);
        account.executeCalls(calls, nonce, deadline, pqSign(owner, "intent", abi.encodePacked(digest)));
    }

    function ownerCall(address target, bytes memory data) internal {
        Call[] memory calls = new Call[](1);
        calls[0] = Call(target, 0, data);
        ownerCalls(calls);
    }

    /// @notice Agent buy of `usd` dollars of WETH with minAmountOut at the oracle floor.
    function buyIntent(uint256 usd) internal view returns (Intent memory i) {
        uint256 amountIn = usd * 1e6;
        i = Intent({
            agentNode: agentNode,
            tokenIn: address(usdc),
            tokenOut: address(weth),
            amountIn: amountIn,
            minAmountOut: oracle.quote(address(usdc), address(weth), amountIn) * 99 / 100,
            poolId: poolId,
            recipient: address(account),
            deadline: uint64(block.timestamp + 5 minutes),
            nonce: account.nonces(agentNode),
            rationaleHash: keccak256("EMA(9) crossed above EMA(21), ADX 27")
        });
    }

    function sellIntent(uint256 wethAmount) internal view returns (Intent memory i) {
        i = buyIntent(0);
        i.tokenIn = address(weth);
        i.tokenOut = address(usdc);
        i.amountIn = wethAmount;
        i.minAmountOut = oracle.quote(address(weth), address(usdc), wethAmount) * 99 / 100;
    }

    function sign(PqKey memory k, Intent memory i) internal returns (bytes memory) {
        return pqSign(k, "intent", abi.encodePacked(account.intentDigest(i)));
    }
}
