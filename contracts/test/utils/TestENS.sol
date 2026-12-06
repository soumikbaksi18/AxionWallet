// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IENS} from "../../src/interfaces/IENS.sol";

/// @notice Minimal ENS registry with the same authorisation rules as the real one.
contract TestENS is IENS {
    struct Record {
        address owner;
        address resolver;
        uint64 ttl;
    }

    mapping(bytes32 => Record) internal _records;

    constructor() {
        _records[bytes32(0)].owner = msg.sender;
    }

    modifier authorised(bytes32 node) {
        require(_records[node].owner == msg.sender, "ENS: unauthorised");
        _;
    }

    function owner(bytes32 node) external view returns (address) {
        return _records[node].owner;
    }

    function resolver(bytes32 node) external view returns (address) {
        return _records[node].resolver;
    }

    function setOwner(bytes32 node, address o) external authorised(node) {
        _records[node].owner = o;
    }

    function setResolver(bytes32 node, address r) external authorised(node) {
        _records[node].resolver = r;
    }

    function setSubnodeOwner(bytes32 node, bytes32 label, address o) public authorised(node) returns (bytes32 sub) {
        sub = keccak256(abi.encodePacked(node, label));
        _records[sub].owner = o;
    }

    function setSubnodeRecord(bytes32 node, bytes32 label, address o, address r, uint64 ttl) external {
        bytes32 sub = setSubnodeOwner(node, label, o);
        _records[sub].resolver = r;
        _records[sub].ttl = ttl;
    }
}
