// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// Gas-optimized SLH-DSA-SHA2-128s verifier from Kagami / Quantum Smart Wallet (MIT, (c) 2026 Andrey Sobol):
// https://github.com/andreysobol/quantum-smart-wallet/blob/868d1d11b8c24f7b787bc9db4b10bfb44743e9e6/slhsol/src/SlhDsaSha2_128s.sol
// License text: LICENSE-quantum-smart-wallet
// Parameter set, hash function and FIPS 205 message/context encoding are unchanged; only the EVM
// driving is optimized (ADRS in one mstore, in-place SHA-256, unrolled WOTS chains).

/// @title SLH-DSA-SHA2-128s signature verification (FIPS 205)
/// @notice Pure-mode verification: the signed message is M' = 0x00 || len(ctx) || ctx || M.
/// Parameters: n = 16, h = 63, d = 7, h' = 9, a = 12, k = 14, lg_w = 4, len = 35, m = 30.
/// Public key: PK.seed || PK.root (32 bytes). Signature: 7,856 bytes.
/// @dev Every tweakable hash is Trunc_16(SHA-256(PK.seed || 0^48 || ADRSc || M)) through the
/// SHA-256 precompile. Requires EVM >= Cancun (uses MCOPY). Research code: not audited.
library SlhDsaSha2_128s {
    uint256 internal constant SIGNATURE_BYTES = 7856;

    /// @notice Verifies `signature` over `message` under the FIPS 205 context string `ctx`.
    function verify(bytes32 publicKey, bytes memory ctx, bytes memory message, bytes calldata signature)
        internal
        view
        returns (bool)
    {
        if (ctx.length > 255) return false;
        // The length byte makes M' unambiguous. Casts are safe: ctx.length <= 255.
        // forge-lint: disable-next-line(encode-packed-collision, unsafe-typecast)
        return verifyInternal(publicKey, abi.encodePacked(uint8(0), uint8(ctx.length), ctx, message), signature);
    }

    /// @notice slh_verify_internal: verifies over an already-formatted M'.
    function verifyInternal(bytes32 publicKey, bytes memory mPrime, bytes calldata signature)
        internal
        view
        returns (bool)
    {
        if (signature.length != SIGNATURE_BYTES) return false;
        bytes16 pkSeed = bytes16(publicKey);
        bytes16 pkRoot = bytes16(uint128(uint256(publicKey)));
        return recoverRoot(mPrime, signature, pkSeed, pkRoot) == pkRoot;
    }

    /// @notice Recomputes the hypertree root that `sig` commits to for message `m`.
    ///         The signature is valid iff the result equals `pkRoot`.
    /// @dev    `sig.length` must be SIG_BYTES; the caller checks it.
    function recoverRoot(bytes memory m, bytes calldata sig, bytes16 pkSeed, bytes16 pkRoot)
        internal
        view
        returns (bytes16 root)
    {
        assembly ("memory-safe") {
            let ok := 1 // AND of every SHA-256 staticcall result
            let b := mload(0x40)
            pkSeed := and(pkSeed, shl(128, not(0)))

            // ---- H_msg (Section 11.2.1) -----------------------------------------
            // MGF1-SHA-256(R || PK.seed || SHA-256(R || PK.seed || PK.root || M), 30).
            // 30 <= 32, so MGF1 is a single block with counter 0. Built in place in the
            // free memory past `b`; nothing is allocated for it.
            calldatacopy(b, sig.offset, 16) // R
            mstore(add(b, 16), pkSeed)
            mstore(add(b, 32), and(pkRoot, shl(128, not(0))))
            let mlen := mload(m)
            mcopy(add(b, 48), add(m, 32), mlen)
            ok := staticcall(gas(), 0x02, b, add(48, mlen), add(b, 32), 0x20) // inner, after R || PK.seed
            mstore(add(b, 64), 0) // MGF1 counter
            ok := and(ok, staticcall(gas(), 0x02, b, 68, 0x00, 0x20))
            let digest := mload(0x00)

            // idx_tree (54 bits, digest bytes 21..28) and idx_leaf (9 bits, bytes 28..30) as
            // one 63-bit path: each layer consumes its low 9 bits as the leaf index.
            let path := or(shl(9, and(shr(32, digest), sub(shl(54, 1), 1))), and(shr(16, digest), 511))

            // b   = [b, b+160):    header + up to two nodes (118 bytes) + 32-byte store slack
            // big = [b+160, b+832): header + up to 35 nodes (646 bytes) + 32-byte store slack
            mstore(0x40, add(b, 832))
            mstore(b, pkSeed) // PK.seed, then zeros up to byte 64 (and a zero ADRS)
            mstore(add(b, 32), 0)
            mstore(add(b, 64), 0)
            mstore(add(b, 160), pkSeed)
            mstore(add(b, 192), 0)
            let b54 := add(b, 54) // address word
            let b86 := add(b, 86) // current node / left child

            // ---- Algorithm 17: fors_pkFromSig ----------------------------------
            {
                // FORS_TREE address: layer 0, tree, keypair = leaf
                let a3 := or(or(shl(95, and(path, not(511))), shl(64, and(path, 511))), shl(96, 3))
                let md := shr(88, digest) // first 21 bytes: 14 FORS indices of 12 bits
                let o := add(sig.offset, 16)
                for { let i := 0 } lt(i, 14) { i := add(i, 1) } {
                    // t = global leaf index i * 2^a + idx; its ancestor at height h is t >> h
                    let t := add(shl(12, i), and(shr(sub(156, mul(12, i)), md), 0xfff))
                    mstore(b86, calldataload(o)) // secret value
                    mstore(b54, or(a3, t))
                    ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20)) // leaf = F(sk)
                    for { let h := shl(32, 1) } lt(h, shl(32, 13)) { h := add(h, shl(32, 1)) } {
                        o := add(o, 16)
                        // index bit 0: the current node is the left child, the sibling goes right
                        switch and(t, 1)
                        case 0 { mstore(add(b, 102), calldataload(o)) }
                        default {
                            let cur := mload(b86)
                            mstore(b86, calldataload(o))
                            mstore(add(b, 102), cur)
                        }
                        t := shr(1, t)
                        mstore(b54, or(a3, or(h, t)))
                        ok := and(ok, staticcall(gas(), 0x02, b, 118, b86, 0x20))
                    }
                    o := add(o, 16)
                    mstore(add(add(b, 246), shl(4, i)), mload(b86)) // root i into big
                }
                mstore(add(b, 214), add(a3, shl(96, 1))) // FORS_ROOTS (type 4), same tree and keypair
                ok := and(ok, staticcall(gas(), 0x02, add(b, 160), 310, b86, 0x20)) // 86 + k * n
            }

            // ---- Algorithm 13: ht_verify (Algorithms 8 + 11 per layer) ---------
            let off := add(sig.offset, 2928) // n + k * (a + 1) * n
            // lay = layer << 168, already in address position
            for { let lay := 0 } lt(lay, shl(168, 7)) { lay := add(lay, shl(168, 1)) } {
                // WOTS_HASH address: this layer, tree = path >> 9, keypair = leaf = path & 511
                let a0 := or(lay, or(shl(95, and(path, not(511))), shl(64, and(path, 511))))

                // Base-16 digits of the 16-byte node from the layer below, plus checksum
                // (FIPS 205 Algorithm 8 lines 1-7). x = the 32 message digits.
                let digits := shr(128, mload(b86))
                {
                    // csum = sum(15 - digit) = 480 - sum(digits); nibble sum by lane folding:
                    // 4-bit -> 8-bit lanes (<= 30), -> 16-bit lanes (<= 60), then one multiply.
                    let s :=
                        add(
                            and(digits, 0x0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f),
                            and(shr(4, digits), 0x0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f)
                        )
                    s :=
                        add(and(s, 0x00ff00ff00ff00ff00ff00ff00ff00ff), and(shr(8, s), 0x00ff00ff00ff00ff00ff00ff00ff00ff))
                    // 35 digits as one 140-bit word: 32 message digits, then 3 checksum digits
                    digits :=
                        or(shl(12, digits), sub(480, and(shr(112, mul(s, 0x00010001000100010001000100010001)), 0xffff)))
                }

                // wots_pkFromSig. k = 16 * i: calldata offset of chain i and its slot in big
                for { let k := 0 } lt(k, 560) { k := add(k, 16) } {
                    let dgt := and(shr(shr(2, sub(544, k)), digits), 15)
                    // Chain value lives at [b+86, b+102). Each step rewrites the address
                    // word and lets the precompile write its 32-byte output over the value;
                    // the 16 bytes of spill at [b+102, b+118) are outside the 102-byte input.
                    mstore(b86, calldataload(add(off, k)))
                    let adr := or(a0, or(shl(28, k), dgt)) // chain = i = k / 16, hash = dgt
                    // 15 - dgt steps, unrolled by the bits of the step count (8 + 4 + 2 + 1)
                    // so the chain needs no loop counter or back-jump.
                    let steps := sub(15, dgt)
                    if and(steps, 8) {
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                    }
                    if and(steps, 4) {
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                    }
                    if and(steps, 2) {
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                        adr := add(adr, 1)
                    }
                    if and(steps, 1) {
                        mstore(b54, adr)
                        ok := and(ok, staticcall(gas(), 0x02, b, 102, b86, 0x20))
                    }
                    // 32-byte copy; the low 16 bytes are overwritten by chain i + 1
                    mstore(add(add(b, 246), k), mload(b86))
                }
                mstore(add(b, 214), or(a0, shl(96, 1))) // WOTS_PK
                ok := and(ok, staticcall(gas(), 0x02, add(b, 160), 646, b86, 0x20)) // 86 + len * n

                // xmss_pkFromSig: climb h' = 9 levels. TREE address: keypair = 0
                {
                    let a2 := or(lay, or(shl(95, and(path, not(511))), shl(96, 2)))
                    let t := and(path, 511)
                    let o := add(off, 560)
                    for { let h := shl(32, 1) } lt(h, shl(32, 10)) { h := add(h, shl(32, 1)) } {
                        // index bit 0: the current node is the left child, the sibling goes right
                        switch and(t, 1)
                        case 0 { mstore(add(b, 102), calldataload(o)) }
                        default {
                            let cur := mload(b86)
                            mstore(b86, calldataload(o))
                            mstore(add(b, 102), cur)
                        }
                        t := shr(1, t)
                        mstore(b54, or(a2, or(h, t)))
                        ok := and(ok, staticcall(gas(), 0x02, b, 118, b86, 0x20))
                        o := add(o, 16)
                    }
                }
                path := shr(9, path)
                off := add(off, 704) // (len + h') * n
            }
            if iszero(ok) { revert(0, 0) } // a SHA-256 call ran out of gas
            root := and(mload(b86), shl(128, not(0)))
        }
    }
}
