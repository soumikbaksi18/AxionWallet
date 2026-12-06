// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";

import {AxionAccount} from "../src/AxionAccount.sol";
import {AxionFactory} from "../src/AxionFactory.sol";
import {AxionPolicy} from "../src/AxionPolicy.sol";
import {AxionRegistry} from "../src/AxionRegistry.sol";
import {AxionResolver} from "../src/AxionResolver.sol";
import {FeedOracle} from "../src/oracles/FeedOracle.sol";

/// @notice Read-only check of a deployment file against the chain. Sends nothing.
/// A contract creation that ran out of gas leaves an address with no code, and calls to it
/// still "succeed", so run this after every deployment:
///
///   forge script script/CheckDeployment.s.sol --rpc-url $SEPOLIA_RPC_URL
///
/// Env (optional): DEPLOYMENT (default deployments/sepolia.json).
contract CheckDeployment is Script {
    using StateLibrary for IPoolManager;

    string internal json;
    uint256 internal failures;

    function run() external {
        string memory path = vm.envOr("DEPLOYMENT", string("deployments/sepolia.json"));
        json = vm.readFile(path);
        console2.log("checking", path, "on chain", block.chainid);
        _check(vm.parseJsonUint(json, ".chainId") == block.chainid, "chainId matches the RPC");

        string[13] memory names = [
            "poolManager",
            "lpRouter",
            "swapRouter",
            "usdc",
            "weth",
            "oracle",
            "ens",
            "resolver",
            "verifier",
            "policy",
            "implementation",
            "factory",
            "currency0"
        ];
        for (uint256 i; i < names.length; ++i) {
            _check(_addr(names[i]).code.length != 0, string.concat(names[i], " has code"));
        }
        if (failures != 0) revert("some contracts have no code: redeploy them (see DeploySepolia resume env)");

        AxionFactory factory = AxionFactory(_addr("factory"));
        AxionRegistry registry = AxionRegistry(_addr("ens"));
        AxionAccount implementation = AxionAccount(payable(_addr("implementation")));
        AxionPolicy policy = AxionPolicy(_addr("policy"));
        bytes32 rootNode = vm.parseJsonBytes32(json, ".rootNode");

        _check(factory.implementation() == address(implementation), "factory -> implementation");
        _check(address(factory.ens()) == address(registry), "factory -> registry");
        _check(factory.resolver() == _addr("resolver"), "factory -> resolver");
        _check(factory.rootNode() == rootNode, "factory root node");
        _check(registry.owner(rootNode) == address(factory), "the factory owns the root name");
        _check(address(AxionResolver(_addr("resolver")).ens()) == address(registry), "resolver -> registry");
        _check(AxionResolver(_addr("resolver")).supportsInterface(0x9061b923), "resolver answers ENSIP-10 resolve");
        _check(address(implementation.poolManager()) == _addr("poolManager"), "account -> PoolManager");
        _check(address(implementation.ens()) == address(registry), "account -> registry");
        _check(address(implementation.resolver()) == _addr("resolver"), "account -> resolver");
        _check(address(implementation.policy()) == address(policy), "account -> policy");
        _check(address(implementation.verifier()) == _addr("verifier"), "account -> verifier");
        _check(address(policy.resolver()) == _addr("resolver"), "policy -> resolver");
        _check(address(policy.oracle()) == _addr("oracle"), "policy -> oracle");
        _check(FeedOracle(_addr("oracle")).feeder() == _addr("relayer"), "the relayer feeds the oracle");

        PoolId id = PoolId.wrap(vm.parseJsonBytes32(json, ".poolId"));
        IPoolManager manager = IPoolManager(_addr("poolManager"));
        (uint160 sqrtPrice,,,) = manager.getSlot0(id);
        _check(sqrtPrice != 0, "pool is initialised");
        _check(manager.getLiquidity(id) != 0, "pool has liquidity");

        // Not a failure before ScoreBond exists, but until it is set the deployer key can name
        // the one address allowed to write axion.score.
        address scoreWriter = AxionResolver(_addr("resolver")).scoreWriter();
        if (scoreWriter == address(0)) {
            console2.log("  note the score writer is not set: the deployer key can still set it, once");
        } else {
            console2.log("  ok   score writer is locked to", scoreWriter);
        }

        if (failures != 0) revert("deployment check failed");
        console2.log("all checks passed");
    }

    function _addr(string memory name) internal view returns (address) {
        return vm.parseJsonAddress(json, string.concat(".", name));
    }

    function _check(bool ok, string memory what) internal {
        console2.log(ok ? "  ok  " : "  FAIL", what);
        if (!ok) ++failures;
    }
}
