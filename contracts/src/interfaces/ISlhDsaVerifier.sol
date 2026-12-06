// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface ISlhDsaVerifier {
    /// @notice True iff `signature` is a valid SLH-DSA-SHA2-128s signature by `publicKey` over
    /// `message` under the FIPS 205 context string `ctx`. Never reverts on a malformed signature.
    function verify(bytes32 publicKey, bytes calldata ctx, bytes calldata message, bytes calldata signature)
        external
        view
        returns (bool);
}
