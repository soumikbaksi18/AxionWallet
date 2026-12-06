// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {AxionFactory} from "../src/AxionFactory.sol";
import {AxionResolver} from "../src/AxionResolver.sol";
import {AxionKeys} from "../src/AxionTypes.sol";
import {AxionFixture} from "./utils/AxionFixture.sol";

contract AxionFactoryTest is AxionFixture {
    function test_createsAtPredictedAddressWithName() public view {
        assertEq(address(account), factory.predict(owner.publicKey));
        assertEq(account.ownerKey(), owner.publicKey);
        assertEq(account.node(), aliceNode);
        assertEq(ens.owner(aliceNode), address(account));
        assertEq(ens.resolver(aliceNode), address(resolver));
        assertEq(resolver.addr(aliceNode), address(account));
        assertTrue(factory.isAccount(address(account)));
    }

    function test_createIsIdempotent() public {
        assertEq(factory.createAccount(owner.publicKey, "someone-else"), address(account));
        assertEq(account.node(), aliceNode);
    }

    function test_namesAreFirstComeAndValidated() public {
        vm.expectRevert(AxionFactory.NameTaken.selector);
        factory.createAccount(bytes32(uint256(11)), "alice");
        string[4] memory bad = ["-bob", "bob-", "Bob", "b.o"];
        for (uint256 i; i < bad.length; ++i) {
            vm.expectRevert(AxionFactory.InvalidLabel.selector);
            factory.createAccount(bytes32(uint256(100 + i)), bad[i]);
        }
    }

    function test_unnamedAccountCanClaimLater() public {
        address a = factory.createAccount(bytes32(uint256(12)), "");
        assertEq(ens.owner(factory.nodeOf("bob")), address(0));
        vm.prank(a);
        factory.claimName("bob");
        assertEq(ens.owner(factory.nodeOf("bob")), a);
        vm.expectRevert(AxionFactory.NotAccount.selector);
        factory.claimName("carol");
    }
}

contract AxionResolverTest is AxionFixture {
    address internal constant SCORE_BOND = address(0x5c0e);

    function test_onlyTheNameOwnerWritesRecords() public {
        vm.expectRevert();
        resolver.setText(agentNode, AxionKeys.STATUS, "active");
        vm.prank(address(account));
        resolver.setText(agentNode, AxionKeys.LAST_ACTION, "hello");
        assertEq(resolver.text(agentNode, AxionKeys.LAST_ACTION), "hello");
    }

    function test_onlyScoreBondWritesTheScore() public {
        vm.prank(address(account));
        vm.expectRevert();
        resolver.setText(agentNode, AxionKeys.SCORE, "99");

        resolver.setScoreWriter(SCORE_BOND);
        vm.expectRevert(AxionResolver.ScoreWriterLocked.selector);
        resolver.setScoreWriter(address(1));

        vm.prank(SCORE_BOND);
        resolver.setText(agentNode, AxionKeys.SCORE, "tier=A;final");
        assertEq(resolver.text(agentNode, AxionKeys.SCORE), "tier=A;final");
    }

    function test_binaryRecordsReadAsHexText() public view {
        assertEq(resolver.text(agentNode, AxionKeys.PQ_KEY), vm.toString(agent.publicKey));
        assertEq(resolver.text(agentNode, AxionKeys.MODEL), "deepseek:deepseek-chat");
        assertEq(resolver.text(agentNode, AxionKeys.STATUS), "active");
    }

    function test_recordsFollowTheCurrentOwner() public {
        assertEq(resolver.text(agentNode, AxionKeys.STATUS), "active");
        vm.prank(address(account));
        ens.setOwner(agentNode, address(0xb0b));
        assertEq(resolver.text(agentNode, AxionKeys.STATUS), "");
        assertEq(resolver.data(agentNode, AxionKeys.PQ_KEY).length, 0);
    }

    function test_supportsInterfaces() public view {
        assertTrue(resolver.supportsInterface(0x59d1d43c));
        assertTrue(resolver.supportsInterface(0x3b3b57de));
        assertTrue(resolver.supportsInterface(0x01ffc9a7));
        assertFalse(resolver.supportsInterface(0xdeadbeef));
    }
}
