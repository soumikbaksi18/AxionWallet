// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title SLH-DSA-SHA2-128s signature verification (FIPS 205)
/// @notice Pure-mode verification: the signed message is M' = 0x00 || len(ctx) || ctx || M.
/// Parameters: n = 16, h = 63, d = 7, h' = 9, a = 12, k = 14, lg_w = 4, len = 35, m = 30.
/// Public key: PK.seed || PK.root (32 bytes). Signature: 7,856 bytes.
/// @dev Every tweakable hash is Trunc_16(SHA-256(PK.seed || 0^48 || ADRSc || M)) through the
/// SHA-256 precompile. Two scratch buffers hold the 64-byte seed block, so each call only
/// writes the 22-byte compressed address and the message. A node is a bytes32 with its 16
/// bytes in the high half.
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
        returns (bool ok)
    {
        if (signature.length != SIGNATURE_BYTES) return false;

        // H_msg = MGF1-SHA-256(R || PK.seed || SHA-256(R || PK.seed || PK.root || M'), 30)
        bytes16 r = bytes16(signature[0:16]);
        bytes32 inner = sha256(abi.encodePacked(r, publicKey, mPrime));
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 digest = uint256(sha256(abi.encodePacked(r, bytes16(publicKey), inner, uint32(0))));

        uint256 md = digest >> 88; // bytes 0..20: 14 FORS indices of 12 bits
        uint256 idxTree = (digest >> 32) & ((1 << 54) - 1); // bytes 21..27, mod 2^54
        uint256 idxLeaf = (digest >> 16) & ((1 << 9) - 1); // bytes 28..29, mod 2^9

        assembly ("memory-safe") {
            // ADRSc (22 bytes) packed into the top of a word:
            // layer << 248 | tree << 184 | type << 176 | word5 << 144 | word6 << 112 | word7 << 80
            // Types: 0 WOTS_HASH, 1 WOTS_PK, 2 TREE, 3 FORS_TREE, 4 FORS_ROOTS.

            // F: one 16-byte input.
            function f(buf, adrs, x) -> out {
                mstore(add(buf, 64), adrs)
                mstore(add(buf, 86), x)
                if iszero(staticcall(gas(), 0x02, buf, 102, 0x00, 0x20)) { revert(0, 0) }
                out := and(mload(0x00), 0xffffffffffffffffffffffffffffffff00000000000000000000000000000000)
            }

            // H: two 16-byte inputs.
            function h(buf, adrs, left, right) -> out {
                mstore(add(buf, 64), adrs)
                mstore(add(buf, 86), left)
                mstore(add(buf, 102), right)
                if iszero(staticcall(gas(), 0x02, buf, 118, 0x00, 0x20)) { revert(0, 0) }
                out := and(mload(0x00), 0xffffffffffffffffffffffffffffffff00000000000000000000000000000000)
            }

            // T_l: the message (l bytes) is already at buf + 86. Write ADRSc without touching it.
            function t(buf, adrs, l) -> out {
                let p := add(buf, 64)
                mstore(p, or(adrs, and(mload(p), 0xffffffffffffffffffff)))
                if iszero(staticcall(gas(), 0x02, buf, add(86, l), 0x00, 0x20)) { revert(0, 0) }
                out := and(mload(0x00), 0xffffffffffffffffffffffffffffffff00000000000000000000000000000000)
            }

            // Climbs a Merkle authentication path of `height` levels from `node`.
            // `base` holds layer, tree, type and keypair; word6 = level, word7 = index at that level.
            function climb(buf, base, node, leafIndex, height, sigOff) -> root {
                let index := leafIndex
                for { let j := 0 } lt(j, height) { j := add(j, 1) } {
                    let auth :=
                        and(
                            calldataload(add(sigOff, shl(4, j))),
                            0xffffffffffffffffffffffffffffffff00000000000000000000000000000000
                        )
                    let bit := and(index, 1)
                    index := shr(1, index)
                    let adrs := or(base, or(shl(112, add(j, 1)), shl(80, index)))
                    switch bit
                    case 0 { node := h(buf, adrs, node, auth) }
                    default { node := h(buf, adrs, auth, node) }
                }
                root := node
            }

            // fors_pkFromSig. Roots collect at tbuf + 86, then T_k compresses them.
            function forsPk(fbuf, tbuf, sigOff, md_, tree, leaf) -> pk {
                let base := or(shl(184, tree), or(shl(176, 3), shl(144, leaf)))
                for { let i := 0 } lt(i, 14) { i := add(i, 1) } {
                    let idx := and(shr(sub(156, mul(12, i)), md_), 0xfff)
                    let treeIndex := add(shl(12, i), idx)
                    let sk :=
                        and(calldataload(sigOff), 0xffffffffffffffffffffffffffffffff00000000000000000000000000000000)
                    let node := f(fbuf, or(base, shl(80, treeIndex)), sk)
                    node := climb(fbuf, base, node, treeIndex, 12, add(sigOff, 16))
                    mstore(add(tbuf, add(86, shl(4, i))), node)
                    sigOff := add(sigOff, 208) // (1 + a) * n
                }
                pk := t(tbuf, or(shl(184, tree), or(shl(176, 4), shl(144, leaf))), 224)
            }

            // wots_pkFromSig: 32 message nibbles + 3 checksum nibbles, chains end at w - 1 = 15.
            function wotsPk(fbuf, tbuf, sigOff, layerTree, leaf, msg) -> pk {
                let csum := 0
                for { let i := 0 } lt(i, 32) { i := add(i, 1) } {
                    csum := add(csum, sub(15, and(shr(sub(252, shl(2, i)), msg), 15)))
                }
                let kp := or(layerTree, shl(144, leaf)) // type WOTS_HASH = 0
                for { let i := 0 } lt(i, 35) { i := add(i, 1) } {
                    let start
                    switch lt(i, 32)
                    case 1 { start := and(shr(sub(252, shl(2, i)), msg), 15) }
                    default { start := and(shr(shl(2, sub(34, i)), csum), 15) }
                    let tmp :=
                        and(
                            calldataload(add(sigOff, shl(4, i))),
                            0xffffffffffffffffffffffffffffffff00000000000000000000000000000000
                        )
                    let chainAdrs := or(kp, shl(112, i))
                    for { let s := start } lt(s, 15) { s := add(s, 1) } {
                        tmp := f(fbuf, or(chainAdrs, shl(80, s)), tmp)
                    }
                    mstore(add(tbuf, add(86, shl(4, i))), tmp)
                }
                pk := t(tbuf, or(layerTree, or(shl(176, 1), shl(144, leaf))), 560)
            }

            let seed := and(publicKey, 0xffffffffffffffffffffffffffffffff00000000000000000000000000000000)
            let fbuf := mload(0x40)
            let tbuf := add(fbuf, 0xa0) // fbuf hashes 118 bytes; h() writes a full word at +102
            mstore(0x40, add(tbuf, 0x2c0)) // tbuf needs 86 + 560 + 32 bytes of slack
            mstore(fbuf, seed)
            mstore(add(fbuf, 0x20), 0)
            mstore(tbuf, seed)
            mstore(add(tbuf, 0x20), 0)

            let sigOff := add(signature.offset, 16)
            let node := forsPk(fbuf, tbuf, sigOff, md, idxTree, idxLeaf)
            sigOff := add(sigOff, 2912) // k * (1 + a) * n

            // Hypertree: 7 XMSS layers of WOTS (560 bytes) + auth path (144 bytes).
            for { let layer := 0 } lt(layer, 7) { layer := add(layer, 1) } {
                if layer {
                    idxLeaf := and(idxTree, 511)
                    idxTree := shr(9, idxTree)
                }
                let layerTree := or(shl(248, layer), shl(184, idxTree))
                node := wotsPk(fbuf, tbuf, sigOff, layerTree, idxLeaf, node)
                node := climb(fbuf, or(layerTree, shl(176, 2)), node, idxLeaf, 9, add(sigOff, 560))
                sigOff := add(sigOff, 704)
            }

            ok := eq(node, shl(128, publicKey))
        }
    }
}
