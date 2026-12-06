// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {FeedOracle} from "../src/oracles/FeedOracle.sol";

contract FeedOracleTest is Test {
    address internal constant USDC = address(0x1);
    address internal constant WETH = address(0x2);
    address internal feeder = makeAddr("feeder");
    FeedOracle internal oracle;

    function setUp() public {
        vm.warp(1_800_000_000);
        address[] memory tokens = new address[](2);
        uint8[] memory dec = new uint8[](2);
        (tokens[0], dec[0]) = (USDC, 6);
        (tokens[1], dec[1]) = (WETH, 18);
        oracle = new FeedOracle(feeder, 300, tokens, dec);
        _set(1e18, 3000e18);
    }

    function _set(uint256 usdc, uint256 weth) internal {
        address[] memory tokens = new address[](2);
        uint256[] memory prices = new uint256[](2);
        (tokens[0], prices[0]) = (USDC, usdc);
        (tokens[1], prices[1]) = (WETH, weth);
        vm.prank(feeder);
        oracle.setPrices(tokens, prices);
    }

    function test_quotesBothWays() public view {
        assertEq(oracle.quote(USDC, WETH, 3000e6), 1e18);
        assertEq(oracle.quote(WETH, USDC, 0.5e18), 1500e6);
    }

    function test_onlyFeederSets() public {
        address[] memory tokens = new address[](1);
        uint256[] memory prices = new uint256[](1);
        (tokens[0], prices[0]) = (WETH, 1e18);
        vm.expectRevert(FeedOracle.NotFeeder.selector);
        oracle.setPrices(tokens, prices);
    }

    function test_refusesStaleAndUnknown() public {
        vm.warp(block.timestamp + 301);
        vm.expectRevert(abi.encodeWithSelector(FeedOracle.StalePrice.selector, USDC));
        oracle.quote(USDC, WETH, 1e6);
        vm.expectRevert(abi.encodeWithSelector(FeedOracle.UnknownToken.selector, address(0x3)));
        oracle.quote(address(0x3), WETH, 1e6);
    }

    function test_refusesZeroPrice() public {
        address[] memory tokens = new address[](1);
        uint256[] memory prices = new uint256[](1);
        tokens[0] = WETH;
        vm.prank(feeder);
        vm.expectRevert(FeedOracle.BadPrice.selector);
        oracle.setPrices(tokens, prices);
    }
}
