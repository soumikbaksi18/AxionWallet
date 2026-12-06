// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IAxionOracle} from "../../src/interfaces/IAxionOracle.sol";

/// @notice USD prices (18 decimals) set by the test.
contract MockOracle is IAxionOracle {
    mapping(address => uint256) public usdPrice;
    mapping(address => uint8) public decimals;

    function set(address token, uint256 price, uint8 decimals_) external {
        usdPrice[token] = price;
        decimals[token] = decimals_;
    }

    function quote(address tokenIn, address tokenOut, uint256 amountIn) external view returns (uint256) {
        uint256 usd = Math.mulDiv(amountIn, usdPrice[tokenIn], 10 ** decimals[tokenIn]);
        return Math.mulDiv(usd, 10 ** decimals[tokenOut], usdPrice[tokenOut]);
    }
}
