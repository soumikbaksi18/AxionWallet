// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Price source for the minAmountOut floor. The agent's own quote is never trusted.
interface IAxionOracle {
    /// @return amountOut What `amountIn` of `tokenIn` is worth in `tokenOut` units. Reverts when the price is stale.
    function quote(address tokenIn, address tokenOut, uint256 amountIn) external view returns (uint256 amountOut);
}
