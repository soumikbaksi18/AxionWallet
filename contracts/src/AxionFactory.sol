// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {AxionAccount} from "./AxionAccount.sol";
import {IENS} from "./interfaces/IENS.sol";

/// @title AxionFactory
/// @notice Deploys each account as an ERC-1167 clone at CREATE2(salt = keccak256(PQ public key)),
/// so the address is known before deployment and a recovered phrase finds the same account.
/// It has no owner and no upgrade path. It owns the root ENS name (e.g. axion.eth) only to
/// hand out `<label>.<root>` to new accounts.
contract AxionFactory {
    address public immutable implementation;
    IENS public immutable ens;
    address public immutable resolver;
    bytes32 public immutable rootNode;

    mapping(address => bool) public isAccount;

    event AccountCreated(address indexed account, bytes32 indexed publicKey, bytes32 indexed node, string label);
    event NameClaimed(address indexed account, bytes32 indexed node, string label);

    error InvalidLabel();
    error NameTaken();
    error NotAccount();

    constructor(address implementation_, IENS ens_, address resolver_, bytes32 rootNode_) {
        implementation = implementation_;
        ens = ens_;
        resolver = resolver_;
        rootNode = rootNode_;
    }

    function predict(bytes32 publicKey) public view returns (address) {
        return Clones.predictDeterministicAddress(implementation, keccak256(abi.encodePacked(publicKey)), address(this));
    }

    /// @notice Deploys the account for `publicKey` and gives it `<label>.<root>` (skip with "").
    /// If the account already exists, returns it and changes nothing.
    function createAccount(bytes32 publicKey, string calldata label) external returns (address account) {
        account = predict(publicKey);
        if (account.code.length != 0) return account;
        Clones.cloneDeterministic(implementation, keccak256(abi.encodePacked(publicKey)));
        bytes32 node = bytes(label).length == 0 ? bytes32(0) : _claim(label, account);
        AxionAccount(payable(account)).initialize(publicKey, node);
        isAccount[account] = true;
        emit AccountCreated(account, publicKey, node, label);
    }

    /// @notice Lets an existing account take a name later. The account sets its own records.
    function claimName(string calldata label) external returns (bytes32 node) {
        if (!isAccount[msg.sender]) revert NotAccount();
        node = _claim(label, msg.sender);
        emit NameClaimed(msg.sender, node, label);
    }

    function nodeOf(string calldata label) external view returns (bytes32) {
        return keccak256(abi.encodePacked(rootNode, keccak256(bytes(label))));
    }

    function _claim(string calldata label, address owner) internal returns (bytes32 node) {
        if (!_validLabel(bytes(label))) revert InvalidLabel();
        bytes32 labelhash = keccak256(bytes(label));
        node = keccak256(abi.encodePacked(rootNode, labelhash));
        if (ens.owner(node) != address(0)) revert NameTaken();
        ens.setSubnodeRecord(rootNode, labelhash, owner, resolver, 0);
    }

    /// @dev a-z, 0-9 and inner hyphens, 1-63 bytes (same rule as shared/src/ens.ts).
    function _validLabel(bytes memory b) internal pure returns (bool) {
        if (b.length == 0 || b.length > 63 || b[0] == "-" || b[b.length - 1] == "-") return false;
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            if (!((c >= "a" && c <= "z") || (c >= "0" && c <= "9") || c == "-")) return false;
        }
        return true;
    }
}
