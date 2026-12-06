// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IAxionOracle} from "../interfaces/IAxionOracle.sol";

/// @title FeedOracle
/// @notice USD prices pushed by one feeder, for test networks where no live price feed covers
/// the test tokens. Refuses prices older than `maxAge`. Tokens and the feeder are fixed at
/// deployment; there is no admin.
/// @dev On a production network use PythOracle (or another decentralised feed) instead: this
/// oracle trusts its feeder.
contract FeedOracle is IAxionOracle {
    struct Feed {
        uint8 decimals;
        bool listed;
        uint64 updatedAt;
        uint256 usdPrice; // 18 decimals
    }

    address public immutable feeder;
    uint256 public immutable maxAge;
    mapping(address token => Feed) public feeds;

    event PriceSet(address indexed token, uint256 usdPrice);

    error NotFeeder();
    error UnknownToken(address token);
    error StalePrice(address token);
    error BadPrice();
    error LengthMismatch();
    error ZeroFeeder();

    constructor(address feeder_, uint256 maxAge_, address[] memory tokens, uint8[] memory decimals) {
        if (feeder_ == address(0)) revert ZeroFeeder();
        if (tokens.length != decimals.length) revert LengthMismatch();
        feeder = feeder_;
        maxAge = maxAge_;
        for (uint256 i; i < tokens.length; ++i) {
            feeds[tokens[i]] = Feed(decimals[i], true, 0, 0);
        }
    }

    /// @param usdPrices 18-decimal USD prices, one per token.
    function setPrices(address[] calldata tokens, uint256[] calldata usdPrices) external {
        if (msg.sender != feeder) revert NotFeeder();
        if (tokens.length != usdPrices.length) revert LengthMismatch();
        for (uint256 i; i < tokens.length; ++i) {
            Feed storage f = feeds[tokens[i]];
            // One bad entry fails the whole update, so prices never move half-way.
            // forge-lint: disable-next-line(require-revert-in-loop)
            if (!f.listed) revert UnknownToken(tokens[i]);
            // forge-lint: disable-next-line(require-revert-in-loop)
            if (usdPrices[i] == 0) revert BadPrice();
            f.usdPrice = usdPrices[i];
            // forge-lint: disable-next-line(unsafe-typecast)
            f.updatedAt = uint64(block.timestamp); // fits for ~5e11 years
            emit PriceSet(tokens[i], usdPrices[i]);
        }
    }

    function quote(address tokenIn, address tokenOut, uint256 amountIn) external view returns (uint256) {
        Feed memory fIn = _fresh(tokenIn);
        Feed memory fOut = _fresh(tokenOut);
        uint256 usd = Math.mulDiv(amountIn, fIn.usdPrice, 10 ** fIn.decimals);
        return Math.mulDiv(usd, 10 ** fOut.decimals, fOut.usdPrice);
    }

    function _fresh(address token) internal view returns (Feed memory f) {
        f = feeds[token];
        if (!f.listed) revert UnknownToken(token);
        // Seconds of validator drift don't matter against a maxAge of minutes.
        // forge-lint: disable-next-line(block-timestamp)
        if (f.updatedAt == 0 || block.timestamp > f.updatedAt + maxAge) revert StalePrice(token);
    }
}
