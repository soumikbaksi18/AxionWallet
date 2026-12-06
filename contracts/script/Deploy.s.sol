// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";

import {AxionAccount} from "../src/AxionAccount.sol";
import {AxionFactory} from "../src/AxionFactory.sol";
import {AxionPolicy} from "../src/AxionPolicy.sol";
import {AxionResolver} from "../src/AxionResolver.sol";
import {SlhDsaVerifier} from "../src/SlhDsaVerifier.sol";
import {ISlhDsaVerifier} from "../src/interfaces/ISlhDsaVerifier.sol";
import {IAxionOracle} from "../src/interfaces/IAxionOracle.sol";
import {IENS} from "../src/interfaces/IENS.sol";
import {IPyth, PythOracle} from "../src/oracles/PythOracle.sol";

/// @notice Deploys the signature verifier, resolver, oracle, agent policy, account implementation
/// and factory.
///
/// Required env:
///   POOL_MANAGER   Uniswap v4 PoolManager on the target chain
///   ENS_REGISTRY   ENS registry
///   ROOT_NODE      namehash of the root name (e.g. axion.eth), held unwrapped in the registry
/// Oracle, either:
///   ORACLE         an existing IAxionOracle, or
///   PYTH, USDC, WETH, PYTH_USDC_USD, PYTH_ETH_USD   to deploy a PythOracle
///   ORACLE_MAX_AGE (default 120 s), ORACLE_MAX_CONF_BPS (default 100 = 1%)
/// Optional:
///   SLH_DSA_VERIFIER   an already deployed SlhDsaVerifier (otherwise one is deployed)
///
///   forge script script/Deploy.s.sol --rpc-url $SEPOLIA_RPC_URL --broadcast --account <keystore>
///
/// Afterwards the root name's owner hands it to the factory (the script does this when the
/// deployer owns it): ens.setOwner(ROOT_NODE, factory).
contract Deploy is Script {
    function run() external {
        IPoolManager poolManager = IPoolManager(vm.envAddress("POOL_MANAGER"));
        IENS ens = IENS(vm.envAddress("ENS_REGISTRY"));
        bytes32 rootNode = vm.envBytes32("ROOT_NODE");

        vm.startBroadcast();
        IAxionOracle oracle = IAxionOracle(vm.envOr("ORACLE", address(0)));
        if (address(oracle) == address(0)) oracle = _deployPythOracle();

        AxionResolver resolver = new AxionResolver(ens);
        AxionPolicy policy = new AxionPolicy(resolver, oracle);
        // Stateless, so one verifier can serve every deployment on a chain.
        ISlhDsaVerifier verifier = ISlhDsaVerifier(vm.envOr("SLH_DSA_VERIFIER", address(0)));
        if (address(verifier) == address(0)) verifier = new SlhDsaVerifier();
        AxionAccount implementation = new AxionAccount(poolManager, ens, resolver, policy, verifier);
        AxionFactory factory = new AxionFactory(address(implementation), ens, address(resolver), rootNode);

        bool rootHandedOver;
        if (address(ens).code.length != 0 && ens.owner(rootNode) == msg.sender) {
            ens.setOwner(rootNode, address(factory));
            rootHandedOver = true;
        }
        vm.stopBroadcast();

        console2.log("chainId        ", block.chainid);
        console2.log("oracle         ", address(oracle));
        console2.log("verifier       ", address(verifier));
        console2.log("resolver       ", address(resolver));
        console2.log("policy         ", address(policy));
        console2.log("implementation ", address(implementation));
        console2.log("factory        ", address(factory));
        console2.log(
            rootHandedOver
                ? "root name now owned by the factory"
                : "next: ens.setOwner(ROOT_NODE, factory) from the root owner"
        );
    }

    function _deployPythOracle() internal returns (IAxionOracle) {
        address[] memory tokens = new address[](2);
        bytes32[] memory ids = new bytes32[](2);
        uint8[] memory decimals = new uint8[](2);
        (tokens[0], ids[0], decimals[0]) = (vm.envAddress("USDC"), vm.envBytes32("PYTH_USDC_USD"), 6);
        (tokens[1], ids[1], decimals[1]) = (vm.envAddress("WETH"), vm.envBytes32("PYTH_ETH_USD"), 18);
        return IAxionOracle(
            address(
                new PythOracle(
                    IPyth(vm.envAddress("PYTH")),
                    vm.envOr("ORACLE_MAX_AGE", uint256(120)),
                    vm.envOr("ORACLE_MAX_CONF_BPS", uint256(100)),
                    tokens,
                    ids,
                    decimals
                )
            )
        );
    }
}
