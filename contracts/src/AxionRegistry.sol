// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IENS} from "./interfaces/IENS.sol";

/// @title AxionRegistry
/// @notice Who owns each name under the Axion root (e.g. axion.eth), with the node-based
/// interface and authorisation rules of the ENS registry: the owner of a name sets its resolver
/// and creates its subnames.
/// @dev On networks that run ENSv2 the root name itself is registered in ENS and points at
/// AxionResolver, which answers for every subname through wildcard resolution (ENSIP-10).
/// This registry is what the resolver, the factory and every account read for ownership.
/// It has no admin: the deployer hands the root name to the factory once, and after that
/// nobody can assign a name except its parent's owner.
contract AxionRegistry is IENS {
    struct Record {
        address owner;
        address resolver;
        uint64 ttl;
    }

    address private immutable _deployer;
    /// @notice The root name's node, set once by `bootstrap`.
    bytes32 public rootNode;
    mapping(bytes32 node => Record) internal _records;

    event NewOwner(bytes32 indexed node, bytes32 indexed label, address owner);
    event Transfer(bytes32 indexed node, address owner);
    event NewResolver(bytes32 indexed node, address resolver);

    error Unauthorised(bytes32 node);
    error AlreadyBootstrapped();

    constructor() {
        _deployer = msg.sender;
    }

    modifier authorised(bytes32 node) {
        if (_records[node].owner != msg.sender) revert Unauthorised(node);
        _;
    }

    /// @notice Gives the root name to `owner_` (the factory). Callable once, by the deployer.
    function bootstrap(bytes32 rootNode_, address owner_) external {
        if (msg.sender != _deployer || rootNode != bytes32(0) || rootNode_ == bytes32(0) || owner_ == address(0)) {
            revert AlreadyBootstrapped();
        }
        rootNode = rootNode_;
        _records[rootNode_].owner = owner_;
        emit Transfer(rootNode_, owner_);
    }

    function owner(bytes32 node) external view returns (address) {
        return _records[node].owner;
    }

    function resolver(bytes32 node) external view returns (address) {
        return _records[node].resolver;
    }

    function setOwner(bytes32 node, address owner_) external authorised(node) {
        _records[node].owner = owner_;
        emit Transfer(node, owner_);
    }

    function setResolver(bytes32 node, address resolver_) external authorised(node) {
        _records[node].resolver = resolver_;
        emit NewResolver(node, resolver_);
    }

    function setSubnodeOwner(bytes32 node, bytes32 label, address owner_) public authorised(node) returns (bytes32 sub) {
        sub = keccak256(abi.encodePacked(node, label));
        _records[sub].owner = owner_;
        emit NewOwner(node, label, owner_);
    }

    function setSubnodeRecord(bytes32 node, bytes32 label, address owner_, address resolver_, uint64 ttl) external {
        bytes32 sub = setSubnodeOwner(node, label, owner_);
        _records[sub].resolver = resolver_;
        _records[sub].ttl = ttl;
        emit NewResolver(sub, resolver_);
    }
}
