// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {AxionAgentHook, IScoreStanding} from "../src/AxionAgentHook.sol";
import {AxionKeys, Intent, Mandate} from "../src/AxionTypes.sol";
import {IAccountFactory, IValidationRegistry, ScoreBond} from "../src/ScoreBond.sol";
import {AxionFixture} from "./utils/AxionFixture.sol";

interface ISwapRouter {
    struct TestSettings {
        bool takeClaims;
        bool settleUsingBurn;
    }

    function swap(PoolKey memory key, SwapParams memory params, TestSettings memory settings, bytes memory hookData)
        external
        payable
        returns (int256);
}

contract MockValidationRegistry {
    bytes32 public lastRequest;
    uint8 public lastResponse;
    bytes32 public lastHash;
    bool public fail;

    function setFail(bool f) external {
        fail = f;
    }

    function validationResponse(
        bytes32 requestHash,
        uint8 response,
        string calldata,
        bytes32 responseHash,
        string calldata
    ) external {
        require(!fail, "refused");
        (lastRequest, lastResponse, lastHash) = (requestHash, response, responseHash);
    }
}

contract ScoreBondHookTest is AxionFixture {
    bytes32 internal constant SWAP_TOPIC = keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)");
    uint256 internal constant BOND = 25e6;
    uint256 internal constant WINDOW = 1 hours;
    string internal constant PAYLOAD = '{"v":1,"tier":2,"pnl":"1.250000"}';

    // Only the BEFORE_SWAP bit (1 << 7) is set in the low 14 bits.
    AxionAgentHook internal hook = AxionAgentHook(address(uint160(0xA11CE << 140) | uint160(0x0080)));
    ScoreBond internal scoreBond;
    MockValidationRegistry internal registry;
    address internal auditor;
    address internal challenger = makeAddr("challenger");
    address[] internal members;

    function setUp() public override {
        super.setUp();
        registry = new MockValidationRegistry();
        auditor = factory.createAccount(bytes32(uint256(0xA0D1)), "auditor");
        for (uint256 i; i < 5; ++i) {
            members.push(factory.createAccount(bytes32(0xC000 + i), string.concat("committee-", vm.toString(i))));
        }

        key.fee = LPFeeLibrary.DYNAMIC_FEE_FLAG;
        key.hooks = IHooks(address(hook));
        poolId = keccak256(abi.encode(key));
        scoreBond = new ScoreBond(
            IAccountFactory(address(factory)),
            ens,
            resolver,
            manager,
            key,
            address(usdc),
            BOND,
            WINDOW,
            7 days,
            members,
            3,
            IValidationRegistry(address(registry))
        );
        deployCodeTo(
            "AxionAgentHook.sol:AxionAgentHook",
            abi.encode(address(manager), IScoreStanding(address(scoreBond))),
            address(hook)
        );
        resolver.setScoreWriter(address(scoreBond));

        uint160 sqrtPrice = Currency.unwrap(key.currency0) == address(usdc)
            ? uint160(Math.sqrt(Math.mulDiv(1e18, 2 ** 192, 3000e6)))
            : uint160(Math.sqrt(Math.mulDiv(3000e6, 2 ** 192, 1e18)));
        manager.initialize(key, sqrtPrice);
        lpRouter.modifyLiquidity(
            key, ModifyLiquidityParams(TickMath.minUsableTick(60), TickMath.maxUsableTick(60), 5e15, 0), ""
        );

        // The agent trades in the hooked pool from here on.
        Mandate memory m = defaultMandate();
        ownerCall(address(resolver), abi.encodeCall(resolver.setData, (agentNode, AxionKeys.POLICY, abi.encode(m))));

        usdc.mint(auditor, 1000e6);
        usdc.mint(challenger, 1000e6);
        vm.prank(auditor);
        usdc.approve(address(scoreBond), type(uint256).max);
        vm.prank(challenger);
        usdc.approve(address(scoreBond), type(uint256).max);
        vm.roll(1000);
    }

    function _post(uint8 tier) internal returns (uint256 id) {
        vm.prank(auditor);
        id = scoreBond.postScore(agentNode, 10, uint64(block.number - 1), tier, PAYLOAD);
    }

    function _votes(uint256 id, bool wrong, uint256 n) internal {
        for (uint256 i; i < n; ++i) {
            vm.prank(members[i]);
            scoreBond.vote(id, wrong);
        }
    }

    /// @dev Runs an agent buy and returns the LP fee the pool charged for it.
    function _buyFee() internal returns (uint24 fee) {
        Intent memory i = buyIntent(5);
        bytes memory sig = sign(agent, i);
        vm.recordLogs();
        assertTrue(account.execute(i, key, sig));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 j; j < logs.length; ++j) {
            if (logs[j].topics[0] == SWAP_TOPIC) {
                assertEq(address(uint160(uint256(logs[j].topics[2]))), address(account), "hook sender is the account");
                (,,,,, fee) = abi.decode(logs[j].data, (int128, int128, uint160, uint128, int24, uint24));
                return fee;
            }
        }
        revert("no swap");
    }

    function test_postTakesABondAndOnlyFromAnotherAxionAccount() public {
        vm.expectRevert(ScoreBond.NotAxionAccount.selector);
        vm.prank(challenger);
        scoreBond.postScore(agentNode, 10, 20, 2, PAYLOAD);

        usdc.mint(address(account), BOND);
        vm.startPrank(address(account));
        usdc.approve(address(scoreBond), BOND);
        vm.expectRevert(ScoreBond.SelfScore.selector);
        scoreBond.postScore(agentNode, 10, 20, 2, PAYLOAD);
        vm.stopPrank();

        vm.startPrank(auditor);
        vm.expectRevert(ScoreBond.UnknownAgent.selector);
        scoreBond.postScore(keccak256("nobody"), 10, 20, 2, PAYLOAD);
        vm.expectRevert(ScoreBond.BadRange.selector);
        scoreBond.postScore(agentNode, 10, uint64(block.number), 2, PAYLOAD);
        vm.expectRevert(ScoreBond.BadTier.selector);
        scoreBond.postScore(agentNode, 10, 20, 3, PAYLOAD);
        vm.stopPrank();

        uint256 before = usdc.balanceOf(auditor);
        uint256 id = _post(2);
        assertEq(usdc.balanceOf(auditor), before - BOND);
        assertEq(scoreBond.openScore(agentNode), id);
        (, bool scored, bool pending) = scoreBond.status(agentNode);
        assertFalse(scored);
        assertTrue(pending);

        vm.expectRevert(ScoreBond.ScoreOpen.selector);
        vm.prank(auditor);
        scoreBond.postScore(agentNode, 10, 20, 2, PAYLOAD);
    }

    function test_finalScoreIsWrittenToEnsAndLowersTheFee() public {
        assertEq(_buyFee(), 3000, "unscored agent pays the base fee");

        uint256 id = _post(2);
        vm.expectRevert(ScoreBond.WindowOpen.selector);
        scoreBond.finalize(id, PAYLOAD);
        assertEq(_buyFee(), 3000, "a pending score changes nothing");

        vm.warp(block.timestamp + WINDOW);
        vm.expectRevert(ScoreBond.WindowClosed.selector);
        vm.prank(challenger);
        scoreBond.challenge(id);
        uint256 before = usdc.balanceOf(auditor);
        scoreBond.finalize(id, PAYLOAD);
        assertEq(usdc.balanceOf(auditor), before + BOND, "bond returned");
        assertEq(resolver.text(agentNode, AxionKeys.SCORE), PAYLOAD);
        (uint8 tier, bool scored, bool pending) = scoreBond.status(agentNode);
        assertEq(tier, 2);
        assertTrue(scored);
        assertFalse(pending);
        assertEq(hook.feeFor(address(account)), 500);
        assertEq(_buyFee(), 500, "tier 2 pays 0.05%");

        vm.expectRevert(ScoreBond.WrongState.selector);
        scoreBond.finalize(id, PAYLOAD);

        // The next score must cover later blocks.
        vm.expectRevert(ScoreBond.BadRange.selector);
        vm.prank(auditor);
        scoreBond.postScore(agentNode, 10, 500, 1, PAYLOAD);

        vm.warp(block.timestamp + 7 days + 1);
        assertEq(hook.feeFor(address(account)), 3000, "an old score counts as none");
    }

    function test_tierOnePaysTheMiddleFee() public {
        uint256 id = _post(1);
        vm.warp(block.timestamp + WINDOW);
        scoreBond.finalize(id, PAYLOAD);
        assertEq(_buyFee(), 1500);
    }

    function test_wrongScoreIsSlashedSeventyThirty() public {
        uint256 id = _post(2);
        vm.prank(challenger);
        scoreBond.challenge(id);
        vm.expectRevert(ScoreBond.WrongState.selector);
        scoreBond.finalize(id, PAYLOAD);

        vm.expectRevert(ScoreBond.NotCommittee.selector);
        scoreBond.vote(id, true);
        _votes(id, true, 2);
        vm.expectRevert(ScoreBond.AlreadyVoted.selector);
        vm.prank(members[0]);
        scoreBond.vote(id, true);

        uint256 challengerBefore = usdc.balanceOf(challenger);
        uint256 poolBefore = usdc.balanceOf(address(manager));
        vm.prank(members[2]);
        scoreBond.vote(id, true);

        assertEq(usdc.balanceOf(challenger), challengerBefore + BOND + BOND * 70 / 100, "own bond + 70%");
        assertEq(usdc.balanceOf(address(manager)), poolBefore + BOND * 30 / 100, "30% donated to the pool's LPs");
        assertEq(usdc.balanceOf(address(scoreBond)), 0);
        assertEq(scoreBond.pendingDonation(), 0);
        assertEq(uint8(scoreBond.scores(id).state), uint8(ScoreBond.State.Slashed));
        assertTrue(scoreBond.slashed(auditor));
        assertEq(scoreBond.openScore(agentNode), 0);
        assertEq(resolver.text(agentNode, AxionKeys.SCORE), "", "nothing reaches ENS");
        assertEq(_buyFee(), 3000, "the agent still pays the unscored fee");

        vm.expectRevert(ScoreBond.PosterSlashed.selector);
        vm.prank(auditor);
        scoreBond.postScore(agentNode, 10, 20, 2, PAYLOAD);
    }

    function test_failedChallengePaysThePosterAndTheScoreStands() public {
        uint256 id = _post(2);
        vm.prank(challenger);
        scoreBond.challenge(id);
        uint256 before = usdc.balanceOf(auditor);
        _votes(id, false, 3);
        assertEq(usdc.balanceOf(auditor), before + BOND, "the challenger's bond");
        assertEq(uint8(scoreBond.scores(id).state), uint8(ScoreBond.State.Cleared));

        vm.warp(block.timestamp + WINDOW);
        scoreBond.finalize(id, PAYLOAD);
        assertEq(usdc.balanceOf(auditor), before + 2 * BOND);
        assertEq(hook.feeFor(address(account)), 500);
    }

    function test_unresolvedChallengeExpiresAndReturnsBothBonds() public {
        uint256 id = _post(2);
        vm.prank(challenger);
        scoreBond.challenge(id);
        vm.expectRevert(ScoreBond.TooEarly.selector);
        scoreBond.expire(id);
        vm.warp(block.timestamp + 7 days);
        (uint256 a, uint256 c) = (usdc.balanceOf(auditor), usdc.balanceOf(challenger));
        scoreBond.expire(id);
        assertEq(usdc.balanceOf(auditor), a + BOND);
        assertEq(usdc.balanceOf(challenger), c + BOND);
        assertEq(scoreBond.openScore(agentNode), 0);
    }

    function test_outsiderSwapsAtTheBaseFeeAndOnlyThePoolManagerCallsTheHook() public {
        ISwapRouter router =
            ISwapRouter(deployCode(string.concat(V4, "PoolSwapTest.sol/PoolSwapTest.json"), abi.encode(manager)));
        usdc.approve(address(router), type(uint256).max);
        weth.approve(address(router), type(uint256).max);
        vm.recordLogs();
        router.swap(
            key, SwapParams(true, -1e6, TickMath.MIN_SQRT_PRICE + 1), ISwapRouter.TestSettings(false, false), ""
        );
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint24 fee;
        for (uint256 j; j < logs.length; ++j) {
            if (logs[j].topics[0] == SWAP_TOPIC) {
                (,,,,, fee) = abi.decode(logs[j].data, (int128, int128, uint160, uint128, int24, uint24));
            }
        }
        assertEq(fee, 3000);

        vm.expectRevert(AxionAgentHook.NotPoolManager.selector);
        hook.beforeSwap(address(account), key, SwapParams(true, -1, 0), "");
    }

    function test_finalScoreAnswersTheErc8004Request() public {
        vm.expectRevert(ScoreBond.NotAgentOwner.selector);
        scoreBond.setValidationRequest(agentNode, keccak256("request"));
        vm.prank(address(account));
        scoreBond.setValidationRequest(agentNode, keccak256("request"));

        uint256 id = _post(2);
        vm.warp(block.timestamp + WINDOW);
        scoreBond.finalize(id, PAYLOAD);
        assertEq(registry.lastRequest(), keccak256("request"));
        assertEq(registry.lastResponse(), 100);
        assertEq(registry.lastHash(), keccak256(bytes(PAYLOAD)));
    }

    function test_aRegistryThatRefusesDoesNotBlockTheScore() public {
        vm.prank(address(account));
        scoreBond.setValidationRequest(agentNode, keccak256("request"));
        registry.setFail(true);
        uint256 id = _post(1);
        vm.warp(block.timestamp + WINDOW);
        scoreBond.finalize(id, PAYLOAD);
        assertEq(resolver.text(agentNode, AxionKeys.SCORE), PAYLOAD);
    }
}
