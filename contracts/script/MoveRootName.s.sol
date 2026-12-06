// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {AxionNameHolder, IAxionAccountRegistry} from "../src/AxionNameHolder.sol";

interface IEthRegistry {
    function ownerOf(uint256 id) external view returns (address);
    function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes calldata data) external;
}

/// @notice Moves the root name in ENSv2 from the deployer's ECDSA key to an AxionNameHolder
/// controlled by one Axion PQ account. Run it with the keystore that owns the name:
///
///   CONTROLLER=0x<axion account> forge script script/MoveRootName.s.sol \
///     --rpc-url $SEPOLIA_RPC_URL --account deployer --broadcast --skip-simulation --slow
///
/// Env: CONTROLLER (required, an account created by the factory). Optional: HOLDER (reuse a
/// holder that is already deployed), ETH_REGISTRY, LABEL (default "axion"), DEPLOYMENT.
contract MoveRootName is Script {
    function run() external {
        string memory json = vm.readFile(vm.envOr("DEPLOYMENT", string("deployments/sepolia.json")));
        address factory = vm.parseJsonAddress(json, ".factory");
        address controller = vm.envAddress("CONTROLLER");
        IEthRegistry registry =
            IEthRegistry(vm.envOr("ETH_REGISTRY", address(0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4)));
        string memory label = vm.envOr("LABEL", string("axion"));
        // ENSv2 token id: the labelhash with its low 32 bits (the token version) cleared.
        uint256 id = uint256(keccak256(bytes(label))) & ~uint256(0xffffffff);

        require(IAxionAccountRegistry(factory).isAccount(controller), "CONTROLLER is not an Axion account");

        vm.startBroadcast();
        (, address sender,) = vm.readCallers();
        require(registry.ownerOf(id) == sender, "this key does not own the name in ENSv2");

        address holder = vm.envOr("HOLDER", address(0));
        if (holder == address(0)) holder = address(new AxionNameHolder(IAxionAccountRegistry(factory), controller));
        require(AxionNameHolder(holder).controller() == controller, "HOLDER has a different controller");

        registry.safeTransferFrom(sender, holder, id, 1, "");
        vm.stopBroadcast();

        console2.log("name holder ", holder);
        console2.log("controller  ", controller);
        console2.log("token id    ", id);
    }
}
