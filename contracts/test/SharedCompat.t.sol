// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Call, Intent, Mandate, RejectCode} from "../src/AxionTypes.sol";
import {AxionFixture} from "./utils/AxionFixture.sol";

/// @notice The contracts and @axion/shared must agree byte for byte, or signatures made by the
/// backend and browser would never verify on-chain.
contract SharedCompatTest is AxionFixture {
    function test_accountAddressMatchesShared() public {
        assertEq(factory.predict(owner.publicKey), address(account));
        assertEq(sharedPredict(address(factory), address(implementation), owner.publicKey), address(account));
    }

    function test_intentDigestMatchesShared() public {
        Intent memory i = buyIntent(25);
        assertEq(account.intentDigest(i), sharedDigest(block.chainid, address(account), abi.encode(i)));
        i.agentNode = bytes32(0);
        i.nonce = 7;
        assertEq(account.intentDigest(i), sharedDigest(block.chainid, address(account), abi.encode(i)));
    }

    function test_ownerCallsDigestMatchesShared() public {
        Call[] memory calls = new Call[](2);
        calls[0] = Call(address(usdc), 0, abi.encodeCall(usdc.transfer, (address(0xbeef), 5e6)));
        calls[1] = Call(address(0xcafe), 1 ether, "");
        assertEq(
            account.ownerCallsDigest(calls, 3, 1_900_000_000),
            sharedOwnerDigest(block.chainid, address(account), abi.encode(calls, uint64(3), uint64(1_900_000_000)))
        );
        Call[] memory none = new Call[](0);
        assertEq(
            account.ownerCallsDigest(none, 0, 1),
            sharedOwnerDigest(block.chainid, address(account), abi.encode(none, uint64(0), uint64(1)))
        );
    }

    function test_reportDigestMatchesShared() public {
        string memory note = unicode"self-paused · drawdown 4.1%";
        assertEq(
            account.reportDigest(agentNode, note, true, 9),
            sharedReportDigest(block.chainid, address(account), agentNode, note, true, 9)
        );
    }

    function test_defaultMandateFromSharedDecodes() public {
        Mandate memory m =
            abi.decode(sharedDefaultMandate(address(usdc), address(weth), poolId, block.timestamp), (Mandate));
        assertEq(m.baseToken, address(usdc));
        assertEq(m.tokens.length, 1);
        assertEq(m.tokens[0], address(weth));
        assertEq(m.poolId, poolId);
        assertEq(m.dailyCap, 50e6);
        assertEq(m.allocationCap, 250e6);
        assertEq(m.maxSlippageBps, 100);
        assertEq(m.expiresAt, block.timestamp + 7 days);
        assertEq(m.maxActionsPerHour, 6);
        assertEq(keccak256(abi.encode(m)), keccak256(abi.encode(defaultMandate())));
    }

    function test_rejectCodesMatchShared() public {
        string[] memory names = sharedRejectCodes();
        assertEq(names.length, uint256(type(RejectCode).max));
        for (uint256 i; i < names.length; ++i) {
            assertEq(uint256(_code(names[i])), i + 1, names[i]);
        }
    }

    function _code(string memory n) internal pure returns (RejectCode) {
        bytes32 h = keccak256(bytes(n));
        if (h == keccak256("STATUS_PAUSED")) return RejectCode.STATUS_PAUSED;
        if (h == keccak256("STATUS_REVOKED")) return RejectCode.STATUS_REVOKED;
        if (h == keccak256("MANDATE_EXPIRED")) return RejectCode.MANDATE_EXPIRED;
        if (h == keccak256("DEADLINE")) return RejectCode.DEADLINE;
        if (h == keccak256("TOKEN_NOT_ALLOWED")) return RejectCode.TOKEN_NOT_ALLOWED;
        if (h == keccak256("POOL_NOT_ALLOWED")) return RejectCode.POOL_NOT_ALLOWED;
        if (h == keccak256("RECIPIENT_NOT_ACCOUNT")) return RejectCode.RECIPIENT_NOT_ACCOUNT;
        if (h == keccak256("RATE_LIMIT")) return RejectCode.RATE_LIMIT;
        if (h == keccak256("DAILY_CAP")) return RejectCode.DAILY_CAP;
        if (h == keccak256("ALLOCATION_CAP")) return RejectCode.ALLOCATION_CAP;
        if (h == keccak256("SLIPPAGE")) return RejectCode.SLIPPAGE;
        revert(string.concat("no Solidity code for ", n));
    }
}
