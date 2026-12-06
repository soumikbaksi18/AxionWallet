// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IAxionOracle} from "../interfaces/IAxionOracle.sol";

interface IPyth {
    struct Price {
        int64 price;
        uint64 conf;
        int32 expo;
        uint256 publishTime;
    }

    function getPriceNoOlderThan(bytes32 id, uint256 age) external view returns (Price memory);
}

/// @title PythOracle
/// @notice Converts between tokens through their Pyth USD prices. Refuses stale prices and
/// prices whose confidence interval is too wide. Feeds are fixed at deployment; no admin.
/// @dev Pyth is a pull oracle: the relayer posts a fresh price update before an agent trade.
contract PythOracle is IAxionOracle {
    struct Feed {
        bytes32 id;
        uint8 decimals;
    }

    IPyth public immutable pyth;
    uint256 public immutable maxAge;
    uint256 public immutable maxConfBps;
    mapping(address token => Feed) public feeds;

    error UnknownToken(address token);
    error BadPrice(bytes32 id);
    error PriceUncertain(bytes32 id);
    error LengthMismatch();

    constructor(
        IPyth pyth_,
        uint256 maxAge_,
        uint256 maxConfBps_,
        address[] memory tokens,
        bytes32[] memory ids,
        uint8[] memory decimals
    ) {
        if (tokens.length != ids.length || tokens.length != decimals.length) {
            revert LengthMismatch();
        }
        pyth = pyth_;
        maxAge = maxAge_;
        maxConfBps = maxConfBps_;
        for (uint256 i; i < tokens.length; ++i) {
            feeds[tokens[i]] = Feed(ids[i], decimals[i]);
        }
    }

    function quote(address tokenIn, address tokenOut, uint256 amountIn) external view returns (uint256) {
        Feed memory fIn = feeds[tokenIn];
        Feed memory fOut = feeds[tokenOut];
        if (fIn.id == bytes32(0)) revert UnknownToken(tokenIn);
        if (fOut.id == bytes32(0)) revert UnknownToken(tokenOut);
        (uint256 pIn, int256 eIn) = _price(fIn.id);
        (uint256 pOut, int256 eOut) = _price(fOut.id);

        // out = amountIn * pIn * 10^eIn / 10^dIn * 10^dOut / (pOut * 10^eOut)
        int256 exp = int256(uint256(fOut.decimals)) - int256(uint256(fIn.decimals)) + eIn - eOut;
        // forge-lint: disable-next-line(unsafe-typecast)
        if (exp >= 0) return Math.mulDiv(amountIn, pIn * 10 ** uint256(exp), pOut); // exp is a small exponent sum
        // forge-lint: disable-next-line(unsafe-typecast)
        return Math.mulDiv(amountIn, pIn, pOut * 10 ** uint256(-exp));
    }

    function _price(bytes32 id) internal view returns (uint256 price, int256 expo) {
        IPyth.Price memory p = pyth.getPriceNoOlderThan(id, maxAge);
        if (p.price <= 0) revert BadPrice(id);
        // forge-lint: disable-next-line(unsafe-typecast)
        price = uint256(uint64(p.price)); // positive, checked above
        if (uint256(p.conf) * 10_000 > price * maxConfBps) revert PriceUncertain(id);
        expo = p.expo;
    }
}
