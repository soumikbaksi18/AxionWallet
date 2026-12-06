// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IAxionAccountRegistry {
    function isAccount(address account) external view returns (bool);
}

/// @notice Holds the root name (e.g. axion.eth) in ENSv2 so that no ECDSA key owns it.
/// ENSv2 names are ERC-1155 tokens and an AxionAccount cannot receive one, so this contract
/// receives the name and does only what one AxionAccount tells it to. That account is fixed at
/// deployment and must come from the AxionFactory, so every action on the name (changing its
/// resolver, renewing, transferring) needs an SLH-DSA signature from that account's owner.
/// It has no other owner, no admin and no upgrade path.
contract AxionNameHolder {
    address public immutable controller;

    error NotController();
    error ControllerNotAxionAccount();
    error CallFailed(bytes reason);

    event Executed(address indexed target, bytes data);

    constructor(IAxionAccountRegistry factory, address controller_) {
        if (!factory.isAccount(controller_)) revert ControllerNotAxionAccount();
        controller = controller_;
    }

    /// @notice Calls `target` as the name's owner. Only the controller account may call this,
    /// through its owner-signed `executeCalls`.
    function execute(address target, bytes calldata data) external returns (bytes memory result) {
        if (msg.sender != controller) revert NotController();
        bool ok;
        (ok, result) = target.call(data);
        if (!ok) revert CallFailed(result);
        emit Executed(target, data);
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return this.onERC1155BatchReceived.selector;
    }

    /// @dev ERC-165 and the ERC-1155 receiver interface.
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x4e2312e0;
    }
}
