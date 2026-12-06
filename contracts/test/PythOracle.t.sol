// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IPyth, PythOracle} from "../src/oracles/PythOracle.sol";

contract MockPyth is IPyth {
    mapping(bytes32 => Price) public prices;

    function set(bytes32 id, int64 price, uint64 conf, int32 expo, uint256 publishTime) external {
        prices[id] = Price(price, conf, expo, publishTime);
    }

    function getPriceNoOlderThan(bytes32 id, uint256 age) external view returns (Price memory p) {
        p = prices[id];
        require(p.publishTime + age >= block.timestamp, "StalePrice");
    }
}

contract PythOracleTest is Test {
    bytes32 internal constant ETH_USD = keccak256("ETH/USD");
    bytes32 internal constant USDC_USD = keccak256("USDC/USD");
    address internal constant USDC = address(0x1);
    address internal constant WETH = address(0x2);

    MockPyth internal pyth;
    PythOracle internal oracle;

    function setUp() public {
        vm.warp(1_800_000_000);
        pyth = new MockPyth();
        pyth.set(ETH_USD, 3000_00000000, 1_00000000, -8, block.timestamp); // $3,000 ± $1
        pyth.set(USDC_USD, 1_00000000, 10000, -8, block.timestamp);
        address[] memory tokens = new address[](2);
        bytes32[] memory ids = new bytes32[](2);
        uint8[] memory dec = new uint8[](2);
        (tokens[0], ids[0], dec[0]) = (USDC, USDC_USD, 6);
        (tokens[1], ids[1], dec[1]) = (WETH, ETH_USD, 18);
        oracle = new PythOracle(pyth, 60, 50, tokens, ids, dec);
    }

    function test_convertsBothWays() public view {
        assertEq(oracle.quote(USDC, WETH, 3000e6), 1e18);
        assertEq(oracle.quote(WETH, USDC, 0.5e18), 1500e6);
    }

    function test_refusesStalePrices() public {
        vm.warp(block.timestamp + 61);
        vm.expectRevert(bytes("StalePrice"));
        oracle.quote(USDC, WETH, 1e6);
    }

    function test_refusesWideConfidence() public {
        pyth.set(ETH_USD, 3000_00000000, 30_00000000, -8, block.timestamp); // ±1%, limit 0.5%
        vm.expectRevert(abi.encodeWithSelector(PythOracle.PriceUncertain.selector, ETH_USD));
        oracle.quote(USDC, WETH, 1e6);
    }

    function test_refusesUnknownTokens() public {
        vm.expectRevert(abi.encodeWithSelector(PythOracle.UnknownToken.selector, address(0x3)));
        oracle.quote(USDC, address(0x3), 1e6);
    }
}
