// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Intent, Ledger, RejectCode} from "../AxionTypes.sol";

interface IAxionPolicy {
    /// @notice Whether an agent's intent may execute on `account`, given that agent's counters.
    /// @return code NONE when the intent may execute.
    /// @return buy True for base → token, false for token → base.
    function check(address account, Intent calldata intent, Ledger calldata ledger)
        external
        view
        returns (RejectCode code, bool buy);
}
