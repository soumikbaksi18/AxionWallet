// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

import {AxionAccount} from "../src/AxionAccount.sol";
import {AxionKeys, Call, Intent, Ledger, Mandate, RejectCode} from "../src/AxionTypes.sol";
import {AxionFixture} from "./utils/AxionFixture.sol";

contract AxionAccountTest is AxionFixture {
    event Rejected(bytes32 indexed agentNode, uint64 indexed nonce, RejectCode code, bytes32 rationaleHash);
    event Executed(
        bytes32 indexed agentNode,
        uint64 indexed nonce,
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        bytes32 rationaleHash
    );

    address internal constant ATTACKER = address(0xdead);

    function _balances() internal view returns (uint256, uint256) {
        return (usdc.balanceOf(address(account)), weth.balanceOf(address(account)));
    }

    function _expectReject(Intent memory i, RejectCode code) internal {
        _expectReject(i, key, code);
    }

    function _expectReject(Intent memory i, PoolKey memory k, RejectCode code) internal {
        bytes memory sig = sign(agent, i);
        (uint256 u, uint256 w) = _balances();
        vm.expectEmit(address(account));
        emit Rejected(agentNode, i.nonce, code, i.rationaleHash);
        assertFalse(account.execute(i, k, sig));
        (uint256 u2, uint256 w2) = _balances();
        assertEq(u2, u, "USDC moved on a rejection");
        assertEq(w2, w, "WETH moved on a rejection");
        assertEq(account.nonces(agentNode), i.nonce + 1, "rejection must use up the nonce");
    }

    function _setMandate(Mandate memory m) internal {
        ownerCall(address(resolver), abi.encodeCall(resolver.setData, (agentNode, AxionKeys.POLICY, abi.encode(m))));
    }

    function _setStatus(string memory status) internal {
        ownerCall(address(resolver), abi.encodeCall(resolver.setText, (agentNode, AxionKeys.STATUS, status)));
    }

    // ------------------------------------------------------------ executed paths

    function test_agentBuyExecutes() public {
        Intent memory i = buyIntent(25);
        bytes memory sig = sign(agent, i);
        (uint256 u, uint256 w) = _balances();

        vm.expectEmit(true, true, false, false, address(account));
        emit Executed(agentNode, 0, address(usdc), address(weth), 0, 0, i.rationaleHash);
        uint256 g = gasleft();
        assertTrue(account.execute(i, key, sig));
        emit log_named_uint("agent buy: execute() gas, excluding calldata", g - gasleft());

        (uint256 u2, uint256 w2) = _balances();
        assertEq(u - u2, 25e6);
        assertGe(w2 - w, i.minAmountOut);
        Ledger memory l = account.ledger(agentNode);
        assertEq(l.spentToday, 25e6);
        assertEq(l.deployed, 25e6);
        assertEq(l.actionsThisHour, 1);
        assertEq(account.nonces(agentNode), 1);
    }

    function test_ownerSwapIsNotBoundByTheMandate() public {
        Intent memory i = buyIntent(500); // ten times the agent's daily cap
        i.agentNode = bytes32(0);
        i.nonce = account.nonces(bytes32(0));
        assertTrue(account.execute(i, key, pqSign(owner, "intent", abi.encodePacked(account.intentDigest(i)))));
        assertEq(account.ledger(agentNode).spentToday, 0);
    }

    function test_sellsBackToBaseAreExemptFromCaps() public {
        assertTrue(account.execute(buyIntent(50), key, sign(agent, buyIntent(50))));
        assertEq(account.ledger(agentNode).spentToday, 50e6);

        Intent memory s = sellIntent(0.01e18);
        assertTrue(account.execute(s, key, sign(agent, s)));
        Ledger memory l = account.ledger(agentNode);
        assertEq(l.spentToday, 50e6, "sells do not refund the daily cap");
        assertLt(l.deployed, 50e6 - 29e6, "sells reduce exposure");

        _expectReject(buyIntent(1), RejectCode.DAILY_CAP);
    }

    function test_dailyCapResetsAtUtcMidnight() public {
        assertTrue(account.execute(buyIntent(50), key, sign(agent, buyIntent(50))));
        vm.warp((block.timestamp / 1 days + 1) * 1 days);
        Intent memory i = buyIntent(40);
        assertTrue(account.execute(i, key, sign(agent, i)));
        assertEq(account.ledger(agentNode).deployed, 90e6);
    }

    // ------------------------------------------------------------ every reject code

    function test_rejectsPaused() public {
        _setStatus("paused");
        _expectReject(buyIntent(10), RejectCode.STATUS_PAUSED);
    }

    function test_rejectsRevoked() public {
        _setStatus("revoked");
        _expectReject(buyIntent(10), RejectCode.STATUS_REVOKED);
    }

    function test_unknownStatusReadsAsPaused() public {
        _setStatus("actve");
        _expectReject(buyIntent(10), RejectCode.STATUS_PAUSED);
    }

    function test_rejectsExpiredMandate() public {
        vm.warp(START + 7 days);
        _expectReject(buyIntent(10), RejectCode.MANDATE_EXPIRED);
    }

    function test_rejectsPassedDeadline() public {
        Intent memory i = buyIntent(10);
        i.deadline = uint64(block.timestamp - 1);
        _expectReject(i, RejectCode.DEADLINE);
    }

    function test_rejectsTokenNotOnWhitelist() public {
        Intent memory i = buyIntent(10);
        i.tokenOut = address(new MockERC20("Pepe", "PEPE", 18));
        _expectReject(i, RejectCode.TOKEN_NOT_ALLOWED);
    }

    function test_rejectsPoolNotOnWhitelist() public {
        PoolKey memory other = PoolKey(key.currency0, key.currency1, 500, 10, IHooks(address(0)));
        manager.initialize(other, TickMath.getSqrtPriceAtTick(0));
        Intent memory i = buyIntent(10);
        i.poolId = keccak256(abi.encode(other));
        _expectReject(i, other, RejectCode.POOL_NOT_ALLOWED);
    }

    function test_rejectsRecipientOtherThanAccount() public {
        Intent memory i = buyIntent(10);
        i.recipient = ATTACKER;
        _expectReject(i, RejectCode.RECIPIENT_NOT_ACCOUNT);
    }

    function test_rejectsOverRateLimit() public {
        Mandate memory m = defaultMandate();
        m.maxActionsPerHour = 1;
        _setMandate(m);
        assertTrue(account.execute(buyIntent(5), key, sign(agent, buyIntent(5))));
        _expectReject(buyIntent(5), RejectCode.RATE_LIMIT);
    }

    function test_rejectsOverDailyCap() public {
        _expectReject(buyIntent(51), RejectCode.DAILY_CAP);
    }

    function test_rejectsOverAllocationCap() public {
        Mandate memory m = defaultMandate();
        m.allocationCap = 60e6;
        _setMandate(m);
        assertTrue(account.execute(buyIntent(40), key, sign(agent, buyIntent(40))));
        vm.warp(block.timestamp + 1 days); // daily cap resets, exposure does not
        _expectReject(buyIntent(30), RejectCode.ALLOCATION_CAP);
    }

    function test_rejectsMinOutBelowOracleFloor() public {
        Intent memory i = buyIntent(10);
        i.minAmountOut -= 1;
        _expectReject(i, RejectCode.SLIPPAGE);
    }

    function test_reportsFirstFailureInPolicyOrder() public {
        Intent memory i = buyIntent(500);
        i.recipient = ATTACKER;
        _expectReject(i, RejectCode.RECIPIENT_NOT_ACCOUNT);
    }

    // ------------------------------------------------------------ reverts (cannot cost the account an event)

    function test_revertsOnWrongKey() public {
        Intent memory i = buyIntent(10);
        bytes memory sig = sign(owner, i);
        vm.expectRevert(AxionAccount.BadSignature.selector);
        account.execute(i, key, sig);
    }

    function test_revertsOnTamperedIntent() public {
        Intent memory i = buyIntent(10);
        bytes memory sig = sign(agent, i);
        i.recipient = ATTACKER;
        vm.expectRevert(AxionAccount.BadSignature.selector);
        account.execute(i, key, sig);
    }

    function test_revertsOnReplay() public {
        Intent memory i = buyIntent(10);
        bytes memory sig = sign(agent, i);
        account.execute(i, key, sig);
        vm.expectRevert(abi.encodeWithSelector(AxionAccount.BadNonce.selector, uint64(1), uint64(0)));
        account.execute(i, key, sig);
    }

    function test_revertsOnAnotherChain() public {
        Intent memory i = buyIntent(10);
        bytes memory sig = sign(agent, i);
        vm.chainId(1);
        vm.expectRevert(AxionAccount.BadSignature.selector);
        account.execute(i, key, sig);
    }

    function test_revertsForNameNotOwnedByAccount() public {
        Intent memory i = buyIntent(10);
        i.agentNode = keccak256(abi.encodePacked(aliceNode, keccak256("ghost")));
        vm.expectRevert(abi.encodeWithSelector(AxionAccount.UnknownAgent.selector, i.agentNode));
        account.execute(i, key, "");
    }

    /// An attacker writes their own key and a loose mandate on a name, then gives the name to
    /// the account. The account must not trust records it did not write.
    function test_ignoresRecordsWrittenBeforeTheAccountOwnedTheName() public {
        bytes32 ethNode = keccak256(abi.encodePacked(bytes32(0), keccak256("eth")));
        bytes32 evil = ens.setSubnodeOwner(ethNode, keccak256("evil"), ATTACKER);
        Mandate memory loose = defaultMandate();
        loose.dailyCap = type(uint128).max;
        loose.allocationCap = type(uint128).max;
        vm.startPrank(ATTACKER);
        resolver.setData(evil, AxionKeys.PQ_KEY, abi.encodePacked(agent.publicKey));
        resolver.setData(evil, AxionKeys.POLICY, abi.encode(loose));
        resolver.setText(evil, AxionKeys.STATUS, "active");
        ens.setOwner(evil, address(account));
        vm.stopPrank();

        Intent memory i = buyIntent(5000);
        i.agentNode = evil;
        i.nonce = 0;
        bytes memory sig = sign(agent, i);
        vm.expectRevert(abi.encodeWithSelector(AxionAccount.UnknownAgent.selector, evil));
        account.execute(i, key, sig);
    }

    function test_revertsWhenPoolReturnsLessThanMinOut() public {
        Intent memory i = buyIntent(10);
        i.minAmountOut = i.minAmountOut * 102 / 99; // above the pool price
        bytes memory sig = sign(agent, i);
        try account.execute(i, key, sig) {
            fail();
        } catch (bytes memory reason) {
            assertEq(bytes4(reason), AxionAccount.InsufficientOutput.selector);
        }
        assertEq(account.nonces(agentNode), 0);
    }

    function test_revertsWhenPoolKeyDoesNotMatch() public {
        Intent memory i = buyIntent(10);
        bytes memory sig = sign(agent, i);
        PoolKey memory k = key;
        k.fee = 500;
        vm.expectRevert(AxionAccount.PoolKeyMismatch.selector);
        account.execute(i, k, sig);
    }

    function test_ownerCallsCannotReenterExecute() public {
        Intent memory i = buyIntent(5);
        bytes memory inner = abi.encodeCall(account.execute, (i, key, sign(agent, i)));
        Call[] memory calls = new Call[](1);
        calls[0] = Call(address(account), 0, inner);
        uint64 nonce = account.nonces(bytes32(0));
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig = pqSign(owner, "intent", abi.encodePacked(account.ownerCallsDigest(calls, nonce, deadline)));
        vm.expectRevert(
            abi.encodeWithSelector(
                AxionAccount.CallFailed.selector, 0, abi.encodeWithSelector(AxionAccount.Reentrant.selector)
            )
        );
        account.executeCalls(calls, nonce, deadline, sig);
    }

    function test_unlockCallbackOnlyFromPoolManager() public {
        vm.expectRevert(AxionAccount.NotPoolManager.selector);
        account.unlockCallback("");
    }

    // ------------------------------------------------------------ agent reports and self-pause

    function test_agentCanReportAndPauseItself() public {
        string memory note = "self-paused: drawdown breaker tripped";
        bytes32 d = account.reportDigest(agentNode, note, true, 0);
        account.report(agentNode, note, true, 0, pqSign(agent, "intent", abi.encodePacked(d)));
        assertEq(resolver.text(agentNode, AxionKeys.LAST_ACTION), note);
        assertEq(resolver.text(agentNode, AxionKeys.STATUS), "paused");
        _expectReject(buyIntent(5), RejectCode.STATUS_PAUSED);

        _setStatus("active"); // only the owner can resume it
        Intent memory i = buyIntent(5);
        assertTrue(account.execute(i, key, sign(agent, i)));
    }

    function test_revokedAgentCannotReport() public {
        _setStatus("revoked");
        bytes32 d = account.reportDigest(agentNode, "still here", false, 0);
        bytes memory sig = pqSign(agent, "intent", abi.encodePacked(d));
        vm.expectRevert(abi.encodeWithSelector(AxionAccount.AgentRevoked.selector, agentNode));
        account.report(agentNode, "still here", false, 0, sig);
    }

    /// @dev The batch `burnAgentCalls` in @axion/shared builds: revoke, wipe the key, then give
    /// the subname to the zero address.
    function _burnAgent() internal {
        Call[] memory calls = new Call[](3);
        calls[0] = Call(address(resolver), 0, abi.encodeCall(resolver.setText, (agentNode, AxionKeys.STATUS, "revoked")));
        calls[1] = Call(address(resolver), 0, abi.encodeCall(resolver.setData, (agentNode, AxionKeys.PQ_KEY, "")));
        calls[2] = Call(address(ens), 0, abi.encodeCall(ens.setSubnodeOwner, (aliceNode, keccak256("trader"), address(0))));
        ownerCalls(calls);
    }

    function test_burnedAgentCannotTradeOrReport() public {
        _burnAgent();
        assertEq(ens.owner(agentNode), address(0));
        assertEq(resolver.data(agentNode, AxionKeys.PQ_KEY).length, 0, "a burned name serves no key");

        Intent memory i = buyIntent(5);
        bytes memory sig = sign(agent, i);
        vm.expectRevert(abi.encodeWithSelector(AxionAccount.UnknownAgent.selector, agentNode));
        account.execute(i, key, sig);

        bytes32 d = account.reportDigest(agentNode, "still here", false, 0);
        bytes memory reportSig = pqSign(agent, "intent", abi.encodePacked(d));
        vm.expectRevert(abi.encodeWithSelector(AxionAccount.UnknownAgent.selector, agentNode));
        account.report(agentNode, "still here", false, 0, reportSig);
    }

    function test_reclaimingABurnedNameDoesNotRestoreTheAgent() public {
        _burnAgent();
        // The owner takes the label back: the records it wrote before the burn are served again,
        // and they say revoked with no key.
        ownerCall(address(ens), abi.encodeCall(ens.setSubnodeOwner, (aliceNode, keccak256("trader"), address(account))));
        assertEq(ens.owner(agentNode), address(account));
        assertEq(resolver.text(agentNode, AxionKeys.STATUS), "revoked");

        Intent memory i = buyIntent(5);
        bytes memory sig = sign(agent, i);
        vm.expectRevert(abi.encodeWithSelector(AxionAccount.UnknownAgent.selector, agentNode));
        account.execute(i, key, sig);
    }

    function test_agentCannotWriteRecordsDirectly() public {
        vm.expectRevert();
        resolver.setText(agentNode, AxionKeys.STATUS, "active");
    }

    // ------------------------------------------------------------ owner operations

    function test_ownerCallsMoveFunds() public {
        ownerCall(address(usdc), abi.encodeCall(usdc.transfer, (ATTACKER, 100e6)));
        assertEq(usdc.balanceOf(ATTACKER), 100e6);
    }

    function test_ownerCallsRejectReplayAndExpiry() public {
        Call[] memory calls = new Call[](0);
        uint64 nonce = account.nonces(bytes32(0));
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig = pqSign(owner, "intent", abi.encodePacked(account.ownerCallsDigest(calls, nonce, deadline)));
        account.executeCalls(calls, nonce, deadline, sig);
        vm.expectRevert(abi.encodeWithSelector(AxionAccount.BadNonce.selector, nonce + 1, nonce));
        account.executeCalls(calls, nonce, deadline, sig);
        vm.warp(deadline + 1);
        vm.expectRevert(AxionAccount.DeadlinePassed.selector);
        account.executeCalls(calls, nonce + 1, deadline, sig);
    }

    function test_agentKeyCannotSignOwnerCalls() public {
        Call[] memory calls = new Call[](1);
        calls[0] = Call(address(usdc), 0, abi.encodeCall(usdc.transfer, (ATTACKER, 1)));
        uint64 nonce = account.nonces(bytes32(0));
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig = pqSign(agent, "intent", abi.encodePacked(account.ownerCallsDigest(calls, nonce, deadline)));
        vm.expectRevert(AxionAccount.BadSignature.selector);
        account.executeCalls(calls, nonce, deadline, sig);
    }

    function test_erc1271UsesOwnerKeyAndItsOwnContext() public {
        bytes32 h = keccak256("consent: trader.alice.axion.eth");
        assertEq(account.isValidSignature(h, pqSign(owner, "erc1271", abi.encodePacked(h))), bytes4(0x1626ba7e));
        assertEq(account.isValidSignature(h, pqSign(owner, "intent", abi.encodePacked(h))), bytes4(0xffffffff));
        assertEq(account.isValidSignature(h, pqSign(agent, "erc1271", abi.encodePacked(h))), bytes4(0xffffffff));
    }

    function test_cannotInitializeTwice() public {
        vm.expectRevert(AxionAccount.AlreadyInitialized.selector);
        account.initialize(bytes32(uint256(7)), bytes32(0));
        vm.expectRevert(AxionAccount.AlreadyInitialized.selector);
        implementation.initialize(bytes32(uint256(7)), bytes32(0));
    }
}
