// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IENS} from "./interfaces/IENS.sol";
import {AxionKeys} from "./AxionTypes.sol";

/// @title AxionResolver
/// @notice ENS resolver for Axion names, with one write permission per record:
/// - `axion.score` is written only by ScoreBond, never by the name's owner;
/// - every other record is written by the name's owner in the ENS registry (the account).
/// The agent has no write access here at all: its `axion.lastAction` goes through the
/// account, which checks the agent's SLH-DSA signature first.
/// @dev Records are stored per writer. When a name changes owner, records the old owner wrote
/// are no longer served, so nobody can pre-load an agent key and then hand the name to an account.
contract AxionResolver {
    IENS public immutable ens;
    address private immutable _deployer;
    /// @notice ScoreBond. Set once, after which nobody can change it.
    address public scoreWriter;

    mapping(address writer => mapping(bytes32 node => mapping(string key => bytes))) private _records;
    mapping(address writer => mapping(bytes32 node => address)) private _addrs;

    event TextChanged(bytes32 indexed node, string indexed indexedKey, string key, string value);
    event DataChanged(bytes32 indexed node, string indexed indexedKey, string key, bytes value);
    event AddrChanged(bytes32 indexed node, address a);
    event ScoreWriterSet(address writer);

    error NotAuthorised(bytes32 node, string key);
    error ScoreWriterLocked();

    bytes32 private constant SCORE_HASH = keccak256(bytes(AxionKeys.SCORE));
    bytes32 private constant PQ_KEY_HASH = keccak256(bytes(AxionKeys.PQ_KEY));
    bytes32 private constant POLICY_HASH = keccak256(bytes(AxionKeys.POLICY));

    constructor(IENS ens_) {
        ens = ens_;
        _deployer = msg.sender;
    }

    function setScoreWriter(address writer) external {
        if (msg.sender != _deployer || scoreWriter != address(0) || writer == address(0)) revert ScoreWriterLocked();
        scoreWriter = writer;
        emit ScoreWriterSet(writer);
    }

    /// @notice Who may write `key` on `node`, and whose copy of the record is served.
    function writerOf(bytes32 node, string memory key) public view returns (address) {
        return keccak256(bytes(key)) == SCORE_HASH ? scoreWriter : ens.owner(node);
    }

    function setText(bytes32 node, string calldata key, string calldata value) external {
        _authorise(node, key);
        _records[msg.sender][node][key] = bytes(value);
        emit TextChanged(node, key, key, value);
    }

    function setData(bytes32 node, string calldata key, bytes calldata value) external {
        _authorise(node, key);
        _records[msg.sender][node][key] = value;
        emit DataChanged(node, key, key, value);
    }

    function setAddr(bytes32 node, address a) external {
        if (msg.sender != ens.owner(node)) revert NotAuthorised(node, "addr");
        _addrs[msg.sender][node] = a;
        emit AddrChanged(node, a);
    }

    /// @notice ENSIP-24 style raw bytes.
    function data(bytes32 node, string calldata key) external view returns (bytes memory) {
        return _records[writerOf(node, key)][node][key];
    }

    /// @notice ENSIP-5 text. Binary records (`axion.pqkey`, `axion.policy`) come back as 0x-hex.
    function text(bytes32 node, string calldata key) external view returns (string memory) {
        bytes memory v = _records[writerOf(node, key)][node][key];
        bytes32 k = keccak256(bytes(key));
        return (k == PQ_KEY_HASH || k == POLICY_HASH) && v.length != 0 ? _hex(v) : string(v);
    }

    function addr(bytes32 node) external view returns (address payable) {
        return payable(_addrs[ens.owner(node)][node]);
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 // ERC-165
            || id == 0x3b3b57de // addr(bytes32)
            || id == 0x59d1d43c // text(bytes32,string)
            || id == this.data.selector;
    }

    function _authorise(bytes32 node, string calldata key) private view {
        if (msg.sender != writerOf(node, key) || msg.sender == address(0)) revert NotAuthorised(node, key);
    }

    function _hex(bytes memory b) private pure returns (string memory) {
        bytes memory out = new bytes(2 + b.length * 2);
        bytes16 digits = "0123456789abcdef";
        out[0] = "0";
        out[1] = "x";
        for (uint256 i; i < b.length; ++i) {
            out[2 + i * 2] = digits[uint8(b[i]) >> 4];
            out[3 + i * 2] = digits[uint8(b[i]) & 0x0f];
        }
        return string(out);
    }
}
