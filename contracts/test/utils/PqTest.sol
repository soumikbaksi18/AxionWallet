// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";

/// @notice Real SLH-DSA keys and signatures from @axion/shared (test/ffi/axion.mjs).
abstract contract PqTest is Test {
    struct PqKey {
        bytes32 publicKey;
        bytes secretKey;
    }

    function _ffi(string[] memory args) private returns (bytes memory) {
        string[] memory cmd = new string[](args.length + 2);
        cmd[0] = "node";
        cmd[1] = "test/ffi/axion.mjs";
        for (uint256 i; i < args.length; ++i) {
            cmd[i + 2] = args[i];
        }
        return vm.ffi(cmd);
    }

    function pqKey(uint8 fill) internal returns (PqKey memory k) {
        bytes memory seed = new bytes(48);
        for (uint256 i; i < 48; ++i) {
            seed[i] = bytes1(uint8(uint256(fill) * 7 + i));
        }
        string[] memory a = new string[](2);
        a[0] = "keypair";
        a[1] = vm.toString(seed);
        (k.publicKey, k.secretKey) = abi.decode(_ffi(a), (bytes32, bytes));
    }

    /// @param ctx "intent", "auth" or "erc1271"
    function pqSign(PqKey memory k, string memory ctx, bytes memory message) internal returns (bytes memory) {
        string[] memory a = new string[](4);
        a[0] = "sign";
        a[1] = vm.toString(k.secretKey);
        a[2] = ctx;
        a[3] = vm.toString(message);
        return _ffi(a);
    }

    function sharedDigest(uint256 chainId, address account, bytes memory encodedIntent) internal returns (bytes32) {
        string[] memory a = new string[](4);
        a[0] = "digest";
        a[1] = vm.toString(chainId);
        a[2] = vm.toString(account);
        a[3] = vm.toString(encodedIntent);
        return bytes32(_ffi(a));
    }

    function sharedPredict(address factory, address implementation, bytes32 publicKey) internal returns (address) {
        string[] memory a = new string[](4);
        a[0] = "predict";
        a[1] = vm.toString(factory);
        a[2] = vm.toString(implementation);
        a[3] = vm.toString(publicKey);
        return abi.decode(_ffi(a), (address));
    }

    function sharedOwnerDigest(uint256 chainId, address account, bytes memory encoded) internal returns (bytes32) {
        string[] memory a = new string[](4);
        a[0] = "owner-digest";
        a[1] = vm.toString(chainId);
        a[2] = vm.toString(account);
        a[3] = vm.toString(encoded);
        return bytes32(_ffi(a));
    }

    function sharedReportDigest(
        uint256 chainId,
        address account,
        bytes32 agentNode,
        string memory lastAction,
        bool pause,
        uint64 nonce
    ) internal returns (bytes32) {
        string[] memory a = new string[](7);
        a[0] = "report-digest";
        a[1] = vm.toString(chainId);
        a[2] = vm.toString(account);
        a[3] = vm.toString(agentNode);
        a[4] = vm.toString(bytes(lastAction));
        a[5] = pause ? "1" : "0";
        a[6] = vm.toString(uint256(nonce));
        return bytes32(_ffi(a));
    }

    function sharedDefaultMandate(address baseToken, address token, bytes32 poolId, uint256 now_)
        internal
        returns (bytes memory)
    {
        string[] memory a = new string[](5);
        a[0] = "default-mandate";
        a[1] = vm.toString(baseToken);
        a[2] = vm.toString(token);
        a[3] = vm.toString(poolId);
        a[4] = vm.toString(now_);
        return _ffi(a);
    }

    function sharedRejectCodes() internal returns (string[] memory) {
        string[] memory a = new string[](1);
        a[0] = "codes";
        return abi.decode(_ffi(a), (string[]));
    }
}
