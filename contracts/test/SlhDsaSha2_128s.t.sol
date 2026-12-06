// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {SlhDsaSha2_128s} from "../src/SlhDsaSha2_128s.sol";
import {PqTest} from "./utils/PqTest.sol";

contract VerifierHarness {
    function verify(bytes32 pk, bytes memory ctx, bytes memory message, bytes calldata sig)
        external
        view
        returns (bool)
    {
        return SlhDsaSha2_128s.verify(pk, ctx, message, sig);
    }
}

contract SlhDsaSha2_128sTest is PqTest {
    VerifierHarness internal v;
    PqKey internal key;
    bytes internal constant INTENT_CTX = "axion.intent.v1";

    function setUp() public {
        v = new VerifierHarness();
        key = pqKey(1);
    }

    function _flip(bytes memory sig, uint256 at) internal pure returns (bytes memory out) {
        out = bytes.concat(sig);
        out[at] = bytes1(uint8(out[at]) ^ 0x01);
    }

    function test_acceptsSignaturesFromShared() public {
        bytes memory msg1 = abi.encode(keccak256("swap 25 USDC for WETH"));
        bytes memory sig = pqSign(key, "intent", msg1);
        assertEq(sig.length, 7856);
        assertTrue(v.verify(key.publicKey, INTENT_CTX, msg1, sig));
    }

    function test_acceptsOtherKeysMessagesAndContexts() public {
        PqKey memory other = pqKey(9);
        bytes memory m = "axion.test domain asks you to sign in";
        bytes memory sig = pqSign(other, "auth", m);
        assertTrue(v.verify(other.publicKey, "axion.auth.v1", m, sig));
        bytes memory empty = "";
        bytes memory sig2 = pqSign(key, "erc1271", empty);
        assertTrue(v.verify(key.publicKey, "axion.1271.v1", empty, sig2));
    }

    function test_rejectsTampering() public {
        bytes memory m = abi.encode(bytes32(uint256(42)));
        bytes memory sig = pqSign(key, "intent", m);
        assertTrue(v.verify(key.publicKey, INTENT_CTX, m, sig));

        uint256[6] memory spots = [uint256(0), 16, 2000, 2928, 5000, 7855]; // R, FORS sk, FORS auth, WOTS, deep HT, last byte
        for (uint256 i; i < spots.length; ++i) {
            assertFalse(v.verify(key.publicKey, INTENT_CTX, m, _flip(sig, spots[i])), "flipped signature byte");
        }
        assertFalse(v.verify(key.publicKey, INTENT_CTX, abi.encode(bytes32(uint256(43))), sig), "other message");
        assertFalse(v.verify(key.publicKey, "axion.auth.v1", m, sig), "other context");
        assertFalse(v.verify(pqKey(2).publicKey, INTENT_CTX, m, sig), "other key");
        assertFalse(v.verify(key.publicKey ^ bytes32(uint256(1)), INTENT_CTX, m, sig), "PK.root bit");
        assertFalse(v.verify(key.publicKey ^ bytes32(uint256(1) << 255), INTENT_CTX, m, sig), "PK.seed bit");
    }

    function test_rejectsWrongLength() public {
        bytes memory m = hex"01";
        bytes memory sig = pqSign(key, "intent", m);
        bytes memory longer = bytes.concat(sig, hex"00");
        bytes memory shorter = new bytes(7855);
        assertFalse(v.verify(key.publicKey, INTENT_CTX, m, longer));
        assertFalse(v.verify(key.publicKey, INTENT_CTX, m, shorter));
        assertFalse(v.verify(key.publicKey, INTENT_CTX, m, ""));
    }

    function test_gas() public {
        bytes memory m = abi.encode(keccak256("gas"));
        bytes memory sig = pqSign(key, "intent", m);
        uint256 before = gasleft();
        bool ok = v.verify(key.publicKey, INTENT_CTX, m, sig);
        uint256 used = before - gasleft();
        assertTrue(ok);
        emit log_named_uint("SLH-DSA-SHA2-128s verify gas (call, excl. calldata)", used);
        // Kagami-optimized verifier; the unoptimized port sat around 989k.
        assertLt(used, 800_000);
    }
}
