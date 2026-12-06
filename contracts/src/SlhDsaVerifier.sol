// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ISlhDsaVerifier} from "./interfaces/ISlhDsaVerifier.sol";
import {SlhDsaSha2_128s} from "./SlhDsaSha2_128s.sol";

/// @title SLH-DSA-SHA2-128s verification as a contract
/// @notice Stateless, ownerless and not upgradeable: it only answers whether a signature is
/// valid. Deployed once; AxionAccount holds its address as an immutable and calls it with
/// STATICCALL.
/// @dev The verifier is its own contract so that the account logic stays small enough to
/// deploy in one transaction: on Sepolia the account with the verifier compiled in needed
/// 21.0M gas to deploy, above the 16,777,216 per-transaction limit (EIP-7825).
contract SlhDsaVerifier is ISlhDsaVerifier {
    /// @inheritdoc ISlhDsaVerifier
    function verify(bytes32 publicKey, bytes calldata ctx, bytes calldata message, bytes calldata signature)
        external
        view
        returns (bool)
    {
        return SlhDsaSha2_128s.verify(publicKey, ctx, message, signature);
    }
}
