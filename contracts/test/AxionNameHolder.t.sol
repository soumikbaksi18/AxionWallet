// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {AxionNameHolder, IAxionAccountRegistry} from "../src/AxionNameHolder.sol";

contract FakeFactory is IAxionAccountRegistry {
    mapping(address => bool) public isAccount;

    function add(address a) external {
        isAccount[a] = true;
    }
}

contract Target {
    address public lastCaller;
    uint256 public value;

    function set(uint256 v) external {
        lastCaller = msg.sender;
        value = v;
    }

    function fail() external pure {
        revert("nope");
    }
}

contract AxionNameHolderTest is Test {
    FakeFactory internal factory;
    AxionNameHolder internal holder;
    Target internal target;
    address internal account = makeAddr("account");

    function setUp() public {
        factory = new FakeFactory();
        factory.add(account);
        holder = new AxionNameHolder(factory, account);
        target = new Target();
    }

    function test_controllerMustBeAnAxionAccount() public {
        vm.expectRevert(AxionNameHolder.ControllerNotAxionAccount.selector);
        new AxionNameHolder(factory, makeAddr("eoa"));
    }

    function test_onlyTheControllerCanAct() public {
        vm.expectRevert(AxionNameHolder.NotController.selector);
        holder.execute(address(target), abi.encodeCall(Target.set, (1)));

        vm.prank(account);
        holder.execute(address(target), abi.encodeCall(Target.set, (7)));
        assertEq(target.value(), 7);
        assertEq(target.lastCaller(), address(holder));
    }

    function test_failedCallReverts() public {
        vm.prank(account);
        vm.expectRevert();
        holder.execute(address(target), abi.encodeCall(Target.fail, ()));
    }

    function test_acceptsErc1155() public view {
        assertEq(holder.onERC1155Received(address(0), address(0), 0, 0, ""), bytes4(0xf23a6e61));
        assertEq(
            holder.onERC1155BatchReceived(address(0), address(0), new uint256[](0), new uint256[](0), ""),
            bytes4(0xbc197c81)
        );
        assertTrue(holder.supportsInterface(0x4e2312e0));
        assertTrue(holder.supportsInterface(0x01ffc9a7));
        assertFalse(holder.supportsInterface(0xffffffff));
    }
}
