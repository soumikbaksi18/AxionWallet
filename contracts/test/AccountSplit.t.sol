// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";

import {AxionAccount} from "../src/AxionAccount.sol";
import {AxionPolicy} from "../src/AxionPolicy.sol";
import {Intent, Ledger, RejectCode} from "../src/AxionTypes.sol";
import {SlhDsaVerifier} from "../src/SlhDsaVerifier.sol";
import {IAxionPolicy} from "../src/interfaces/IAxionPolicy.sol";
import {ISlhDsaVerifier} from "../src/interfaces/ISlhDsaVerifier.sol";
import {AxionFixture} from "./utils/AxionFixture.sol";

/// The account calls two stateless contracts, SlhDsaVerifier and AxionPolicy, so that its own
/// code fits in one deployment transaction. These tests pin that size and the split's edges.
contract AccountSplitTest is AxionFixture {
    /// Sepolia charges about 1,580 gas per byte of deployed code, and a transaction is capped
    /// at 16,777,216 gas (EIP-7825): about 10,400 bytes. 9,573 bytes needs 15.2M gas there.
    uint256 internal constant MAX_ACCOUNT_BYTES = 10_000;

    function test_accountLogicFitsInOneDeploymentTransaction() public {
        emit log_named_uint("AxionAccount runtime bytes", address(implementation).code.length);
        assertLe(address(implementation).code.length, MAX_ACCOUNT_BYTES);
    }

    function test_clonesShareTheFixedVerifierAndPolicy() public view {
        assertEq(address(account.policy()), address(policy));
        assertEq(address(account.verifier()), address(implementation.verifier()));
        assertGt(address(account.verifier()).code.length, 0);
    }

    function test_constructorRefusesVerifierOrPolicyWithoutCode() public {
        ISlhDsaVerifier verifier = new SlhDsaVerifier();
        vm.expectRevert(AxionAccount.MissingCode.selector);
        new AxionAccount(IPoolManager(address(1)), ens, resolver, policy, ISlhDsaVerifier(address(0xbeef)));
        vm.expectRevert(AxionAccount.MissingCode.selector);
        new AxionAccount(IPoolManager(address(1)), ens, resolver, IAxionPolicy(address(0xbeef)), verifier);
    }

    function test_verifierContractAnswersWithoutReverting() public {
        ISlhDsaVerifier verifier = account.verifier();
        bytes memory message = abi.encodePacked(keccak256("message"));
        bytes memory sig = pqSign(owner, "intent", message);

        assertTrue(verifier.verify(owner.publicKey, "axion.intent.v1", message, sig));
        assertFalse(verifier.verify(owner.publicKey, "axion.1271.v1", message, sig), "other context");
        assertFalse(verifier.verify(agent.publicKey, "axion.intent.v1", message, sig), "other key");
        assertFalse(verifier.verify(owner.publicKey, "axion.intent.v1", abi.encodePacked(message, uint8(0)), sig));
        sig[4000] ^= 0x01;
        assertFalse(verifier.verify(owner.publicKey, "axion.intent.v1", message, sig), "tampered");
        assertFalse(verifier.verify(owner.publicKey, "axion.intent.v1", message, hex"1234"), "short");
        assertFalse(verifier.verify(owner.publicKey, "axion.intent.v1", message, ""), "empty");
        assertFalse(verifier.verify(owner.publicKey, new bytes(256), message, sig), "context too long");
    }

    function test_accountCheckIsThePolicyOnItsOwnLedger() public view {
        Intent memory i = buyIntent(25);
        (RejectCode a, bool buyA) = account.check(i);
        (RejectCode p, bool buyP) = policy.check(address(account), i, account.ledger(agentNode));
        assertEq(uint8(a), uint8(RejectCode.NONE));
        assertEq(uint8(p), uint8(a));
        assertTrue(buyA && buyP);
    }

    function test_policyBindsTheRecipientToTheAccountItIsAskedAbout() public view {
        Intent memory i = buyIntent(25);
        (RejectCode code,) = policy.check(address(0xdead), i, account.ledger(agentNode));
        assertEq(uint8(code), uint8(RejectCode.RECIPIENT_NOT_ACCOUNT));
    }

    function test_policyAppliesTheLedgerItIsGiven() public view {
        Intent memory i = buyIntent(25);
        Ledger memory l = account.ledger(agentNode);
        l.spentToday = type(uint128).max;
        (RejectCode code,) = policy.check(address(account), i, l);
        assertEq(uint8(code), uint8(RejectCode.DAILY_CAP));
    }

    function test_mandateOfRevertsWithoutAMandate() public {
        assertEq(policy.mandateOf(agentNode).baseToken, address(usdc));
        vm.expectRevert(abi.encodeWithSelector(AxionPolicy.NoMandate.selector, bytes32(uint256(7))));
        policy.mandateOf(bytes32(uint256(7)));
    }
}
