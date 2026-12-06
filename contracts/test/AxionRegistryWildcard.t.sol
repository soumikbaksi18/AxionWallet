// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {AxionRegistry} from "../src/AxionRegistry.sol";
import {AxionResolver} from "../src/AxionResolver.sol";

/// @notice The Sepolia name path: AxionRegistry holds ownership, and ENS reaches every subname
/// through AxionResolver.resolve (ENSIP-10), as the ENSv2 Universal Resolver calls it.
contract AxionRegistryWildcardTest is Test {
    AxionRegistry internal registry;
    AxionResolver internal resolver;

    address internal factory = makeAddr("factory");
    address internal account = makeAddr("account");
    bytes32 internal rootNode = _node(_node(bytes32(0), "eth"), "axion");
    bytes32 internal aliceNode;
    bytes32 internal agentNode;

    // DNS-encoded trader.alice.axion.eth
    bytes internal agentName = abi.encodePacked(
        uint8(6), "trader", uint8(5), "alice", uint8(5), "axion", uint8(3), "eth", uint8(0)
    );

    function setUp() public {
        registry = new AxionRegistry();
        resolver = new AxionResolver(registry);
        registry.bootstrap(rootNode, factory);

        aliceNode = _node(rootNode, "alice");
        agentNode = _node(aliceNode, "trader");
        vm.prank(factory);
        registry.setSubnodeRecord(rootNode, keccak256("alice"), account, address(resolver), 0);
        vm.startPrank(account);
        registry.setSubnodeRecord(aliceNode, keccak256("trader"), account, address(resolver), 0);
        resolver.setAddr(aliceNode, account);
        resolver.setText(agentNode, "axion.status", "active");
        resolver.setData(agentNode, "axion.pqkey", abi.encodePacked(bytes32(uint256(0xabcd))));
        vm.stopPrank();
    }

    function test_bootstrapRunsOnceAndOnlyForTheDeployer() public {
        assertEq(registry.owner(rootNode), factory);
        assertEq(registry.rootNode(), rootNode);
        vm.expectRevert(AxionRegistry.AlreadyBootstrapped.selector);
        registry.bootstrap(rootNode, address(this));

        AxionRegistry fresh = new AxionRegistry();
        vm.prank(factory);
        vm.expectRevert(AxionRegistry.AlreadyBootstrapped.selector);
        fresh.bootstrap(rootNode, factory);
    }

    function test_nobodyOwnsTheRootOfTheTree() public {
        assertEq(registry.owner(bytes32(0)), address(0));
        vm.expectRevert(abi.encodeWithSelector(AxionRegistry.Unauthorised.selector, bytes32(0)));
        registry.setSubnodeOwner(bytes32(0), keccak256("eth"), address(this));
    }

    function test_onlyTheParentOwnerCreatesSubnames() public {
        vm.expectRevert(abi.encodeWithSelector(AxionRegistry.Unauthorised.selector, rootNode));
        registry.setSubnodeOwner(rootNode, keccak256("alice"), address(this));
        vm.expectRevert(abi.encodeWithSelector(AxionRegistry.Unauthorised.selector, aliceNode));
        registry.setSubnodeOwner(aliceNode, keccak256("trader"), address(this));
    }

    function test_resolveText() public view {
        bytes memory out =
            resolver.resolve(agentName, abi.encodeWithSignature("text(bytes32,string)", agentNode, "axion.status"));
        assertEq(abi.decode(out, (string)), "active");
    }

    function test_resolveBinaryRecordAsHexTextAndAsData() public view {
        bytes memory text =
            resolver.resolve(agentName, abi.encodeWithSignature("text(bytes32,string)", agentNode, "axion.pqkey"));
        assertEq(
            abi.decode(text, (string)), "0x000000000000000000000000000000000000000000000000000000000000abcd"
        );
        bytes memory data =
            resolver.resolve(agentName, abi.encodeWithSignature("data(bytes32,string)", agentNode, "axion.pqkey"));
        assertEq(abi.decode(data, (bytes)), abi.encodePacked(bytes32(uint256(0xabcd))));
    }

    function test_resolveAddr() public view {
        bytes memory aliceName = abi.encodePacked(uint8(5), "alice", uint8(5), "axion", uint8(3), "eth", uint8(0));
        bytes memory out = resolver.resolve(aliceName, abi.encodeWithSignature("addr(bytes32)", aliceNode));
        assertEq(abi.decode(out, (address)), account);
        bytes memory multi =
            resolver.resolve(aliceName, abi.encodeWithSignature("addr(bytes32,uint256)", aliceNode, uint256(60)));
        assertEq(abi.decode(multi, (bytes)), abi.encodePacked(account));
        bytes memory other =
            resolver.resolve(aliceName, abi.encodeWithSignature("addr(bytes32,uint256)", aliceNode, uint256(0)));
        assertEq(abi.decode(other, (bytes)).length, 0);
    }

    function test_resolveTakesTheNodeFromTheName() public view {
        // A request that names another node still answers for `name`.
        bytes memory out =
            resolver.resolve(agentName, abi.encodeWithSignature("text(bytes32,string)", aliceNode, "axion.status"));
        assertEq(abi.decode(out, (string)), "active");
    }

    function test_resolveUnknownNameIsEmpty() public view {
        bytes memory name = abi.encodePacked(uint8(3), "bob", uint8(5), "axion", uint8(3), "eth", uint8(0));
        bytes memory out =
            resolver.resolve(name, abi.encodeWithSignature("text(bytes32,string)", bytes32(0), "axion.status"));
        assertEq(abi.decode(out, (string)), "");
    }

    function test_resolveRejectsOtherRecordTypes() public {
        vm.expectRevert(abi.encodeWithSelector(AxionResolver.UnsupportedRecord.selector, bytes4(0xbc1c58d1)));
        resolver.resolve(agentName, abi.encodeWithSignature("contenthash(bytes32)", agentNode));
    }

    function test_supportsExtendedResolver() public view {
        assertTrue(resolver.supportsInterface(0x9061b923));
    }

    function _node(bytes32 parent, string memory label) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(parent, keccak256(bytes(label))));
    }
}
