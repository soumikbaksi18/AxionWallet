// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

import {AxionKeys, Call, Intent, Ledger, RejectCode} from "./AxionTypes.sol";
import {AxionResolver} from "./AxionResolver.sol";
import {IAxionPolicy} from "./interfaces/IAxionPolicy.sol";
import {IENS} from "./interfaces/IENS.sol";
import {ISlhDsaVerifier} from "./interfaces/ISlhDsaVerifier.sol";

/// @title AxionAccount
/// @notice A smart account with no elliptic-curve key. The owner signs with SLH-DSA-SHA2-128s.
/// Agents are ENS subnames owned by this account; each one's key, mandate and status live in
/// its ENS records and are read on every trade. Anyone may relay a signed message and pay its
/// gas; the relayer has no other power.
/// @dev Deployed as ERC-1167 clones by AxionFactory. Immutables live in the implementation.
contract AxionAccount is IUnlockCallback {
    using SafeCast for uint256;

    bytes32 public constant OWNER_NODE = bytes32(0);

    bytes internal constant INTENT_CONTEXT = "axion.intent.v1";
    bytes internal constant ERC1271_CONTEXT = "axion.1271.v1";

    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 public constant INTENT_TYPEHASH = keccak256(
        "Intent(bytes32 agentNode,address tokenIn,address tokenOut,uint256 amountIn,uint256 minAmountOut,bytes32 poolId,address recipient,uint64 deadline,uint64 nonce,bytes32 rationaleHash)"
    );
    bytes32 internal constant CALL_TYPEHASH = keccak256("Call(address target,uint256 value,bytes data)");
    bytes32 internal constant OWNER_CALLS_TYPEHASH =
        keccak256("OwnerCalls(Call[] calls,uint64 nonce,uint64 deadline)Call(address target,uint256 value,bytes data)");
    bytes32 internal constant AGENT_REPORT_TYPEHASH =
        keccak256("AgentReport(bytes32 agentNode,string lastAction,bool pause,uint64 nonce)");

    /// @dev Transient-storage slot of the reentrancy lock.
    bytes32 internal constant LOCK_SLOT = keccak256("axion.account.lock");
    bytes32 internal constant REVOKED = keccak256("revoked");
    uint256 internal constant MAX_LAST_ACTION_BYTES = 280;

    IPoolManager public immutable poolManager;
    IENS public immutable ens;
    AxionResolver public immutable resolver;
    /// @notice The agent policy: stateless code, fixed for the life of the account.
    IAxionPolicy public immutable policy;
    /// @notice The SLH-DSA-SHA2-128s verifier: stateless code, fixed for the life of the account.
    ISlhDsaVerifier public immutable verifier;

    /// @notice SLH-DSA public key (PK.seed || PK.root) of the owner.
    bytes32 public ownerKey;
    /// @notice This account's own ENS name, if it has one.
    bytes32 public node;
    /// @notice Next nonce per signer: OWNER_NODE for the owner, the agent's node for an agent.
    mapping(bytes32 signer => uint64) public nonces;
    mapping(bytes32 agentNode => Ledger) internal _ledgers;

    event Initialized(bytes32 ownerKey, bytes32 node);
    event Executed(
        bytes32 indexed agentNode,
        uint64 indexed nonce,
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        bytes32 rationaleHash
    );
    event Rejected(bytes32 indexed agentNode, uint64 indexed nonce, RejectCode code, bytes32 rationaleHash);
    event OwnerCallsExecuted(uint64 indexed nonce, uint256 count);
    event AgentReported(bytes32 indexed agentNode, uint64 indexed nonce, string lastAction, bool paused);

    error AlreadyInitialized();
    error InvalidKey();
    error BadSignature();
    error BadNonce(uint64 expected, uint64 got);
    error DeadlinePassed();
    error UnknownAgent(bytes32 agentNode);
    error NoMandate(bytes32 agentNode);
    error AgentRevoked(bytes32 agentNode);
    error PoolKeyMismatch();
    error TokensNotInPool();
    error InsufficientOutput(uint256 amountOut, uint256 minAmountOut);
    error NotPoolManager();
    error CallFailed(uint256 index, bytes reason);
    error LastActionTooLong();
    error Reentrant();
    error UnexpectedDelta();
    error MissingCode();

    constructor(
        IPoolManager poolManager_,
        IENS ens_,
        AxionResolver resolver_,
        IAxionPolicy policy_,
        ISlhDsaVerifier verifier_
    ) {
        if (address(verifier_).code.length == 0 || address(policy_).code.length == 0) revert MissingCode();
        poolManager = poolManager_;
        ens = ens_;
        resolver = resolver_;
        policy = policy_;
        verifier = verifier_;
        ownerKey = bytes32(uint256(1)); // the implementation itself can never be initialized
    }

    /// @notice Called once by the factory in the same transaction that deploys the clone.
    function initialize(bytes32 ownerKey_, bytes32 node_) external {
        if (ownerKey != bytes32(0)) revert AlreadyInitialized();
        if (ownerKey_ == bytes32(0)) revert InvalidKey();
        ownerKey = ownerKey_;
        node = node_;
        if (node_ != bytes32(0)) resolver.setAddr(node_, address(this));
        emit Initialized(ownerKey_, node_);
    }

    receive() external payable {}

    /// @dev One signed operation at a time, so a hook or call target can never run a second
    /// intent while the ledger of the first is still being written.
    modifier nonReentrant() {
        bytes32 slot = LOCK_SLOT;
        bool locked;
        assembly ("memory-safe") {
            locked := tload(slot)
        }
        if (locked) revert Reentrant();
        assembly ("memory-safe") {
            tstore(slot, 1)
        }
        _;
        assembly ("memory-safe") {
            tstore(slot, 0)
        }
    }

    // ---------------------------------------------------------------- intents

    /// @notice Runs a signed swap intent. A policy violation by an agent is recorded as
    /// `Rejected` and returns false; a bad signature, wrong nonce or malformed call reverts.
    /// @param key The pool to swap in. Not signed, but must hash to `intent.poolId`.
    function execute(Intent calldata intent, PoolKey calldata key, bytes calldata signature)
        external
        nonReentrant
        returns (bool executed)
    {
        bytes32 agentNode = intent.agentNode;
        bool isOwner = agentNode == OWNER_NODE;
        _verify(isOwner ? ownerKey : _agentKey(agentNode), intentDigest(intent), signature);
        _useNonce(agentNode, intent.nonce);
        if (keccak256(abi.encode(key)) != intent.poolId) revert PoolKeyMismatch();

        bool buy = false;
        if (isOwner) {
            if (block.timestamp > intent.deadline) revert DeadlinePassed();
        } else {
            RejectCode code;
            (code, buy) = check(intent);
            if (code != RejectCode.NONE) {
                emit Rejected(agentNode, intent.nonce, code, intent.rationaleHash);
                return false;
            }
        }

        _settle(intent, key, isOwner, buy);
        return true;
    }

    function _settle(Intent calldata intent, PoolKey calldata key, bool isOwner, bool buy) internal {
        (uint256 paid, uint256 out) = _swap(key, intent);
        if (out < intent.minAmountOut) revert InsufficientOutput(out, intent.minAmountOut);
        if (!isOwner) _record(intent.agentNode, buy, paid, out);
        emit Executed(intent.agentNode, intent.nonce, intent.tokenIn, intent.tokenOut, paid, out, intent.rationaleHash);
    }

    /// @notice The agent policy (AxionPolicy), applied to this account's counters for the agent.
    /// @return code NONE when the intent may execute.
    /// @return buy True for base → token, false for token → base.
    function check(Intent calldata intent) public view returns (RejectCode code, bool buy) {
        return policy.check(address(this), intent, ledger(intent.agentNode));
    }

    // ---------------------------------------------------------------- owner and agent operations

    /// @notice Owner-signed batch of calls: ENS edits (agent key, mandate, status), transfers.
    function executeCalls(Call[] calldata calls, uint64 nonce, uint64 deadline, bytes calldata signature)
        external
        payable
        nonReentrant
    {
        if (block.timestamp > deadline) revert DeadlinePassed();
        _verify(ownerKey, ownerCallsDigest(calls, nonce, deadline), signature);
        _useNonce(OWNER_NODE, nonce);
        for (uint256 i; i < calls.length; ++i) {
            // forge-lint: disable-next-line(arbitrary-send-eth, calls-loop)
            (bool ok, bytes memory reason) = calls[i].target.call{value: calls[i].value}(calls[i].data);
            if (!ok) revert CallFailed(i, reason);
        }
        emit OwnerCallsExecuted(nonce, calls.length);
    }

    /// @notice Agent-signed update of its own `axion.lastAction`. With `pause`, the agent also
    /// pauses itself (its circuit breaker); only the owner can set it active again.
    function report(bytes32 agentNode, string calldata lastAction, bool pause, uint64 nonce, bytes calldata signature)
        external
        nonReentrant
    {
        if (bytes(lastAction).length > MAX_LAST_ACTION_BYTES) revert LastActionTooLong();
        _verify(_agentKey(agentNode), reportDigest(agentNode, lastAction, pause, nonce), signature);
        _useNonce(agentNode, nonce);
        if (keccak256(resolver.data(agentNode, AxionKeys.STATUS)) == REVOKED) revert AgentRevoked(agentNode);
        resolver.setText(agentNode, AxionKeys.LAST_ACTION, lastAction);
        if (pause) resolver.setText(agentNode, AxionKeys.STATUS, "paused");
        emit AgentReported(agentNode, nonce, lastAction, pause);
    }

    /// @notice ERC-1271 with the owner's SLH-DSA key, under its own signing context.
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        return verifier.verify(ownerKey, ERC1271_CONTEXT, abi.encodePacked(hash), signature)
            ? bytes4(0x1626ba7e)
            : bytes4(0xffffffff);
    }

    // ---------------------------------------------------------------- views

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("Axion"), keccak256("1"), block.chainid, address(this)));
    }

    function intentDigest(Intent calldata i) public view returns (bytes32) {
        return _typed(keccak256(abi.encode(INTENT_TYPEHASH, i)));
    }

    function ownerCallsDigest(Call[] calldata calls, uint64 nonce, uint64 deadline) public view returns (bytes32) {
        bytes32[] memory hashes = new bytes32[](calls.length);
        for (uint256 i; i < calls.length; ++i) {
            hashes[i] = keccak256(abi.encode(CALL_TYPEHASH, calls[i].target, calls[i].value, keccak256(calls[i].data)));
        }
        return _typed(keccak256(abi.encode(OWNER_CALLS_TYPEHASH, keccak256(abi.encodePacked(hashes)), nonce, deadline)));
    }

    function reportDigest(bytes32 agentNode, string calldata lastAction, bool pause, uint64 nonce)
        public
        view
        returns (bytes32)
    {
        return
            _typed(keccak256(abi.encode(AGENT_REPORT_TYPEHASH, agentNode, keccak256(bytes(lastAction)), pause, nonce)));
    }

    /// @notice The agent's counters with the day and hour already rolled over.
    function ledger(bytes32 agentNode) public view returns (Ledger memory l) {
        l = _ledgers[agentNode];
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 day = uint64(block.timestamp / 1 days); // fits for ~5e16 years
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 hour = uint64(block.timestamp / 1 hours);
        if (l.day != day) (l.day, l.spentToday) = (day, 0);
        if (l.hour != hour) (l.hour, l.actionsThisHour) = (hour, 0);
    }

    // ---------------------------------------------------------------- Uniswap v4

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (PoolKey memory key, bool zeroForOne, uint256 amountIn, address recipient) =
            abi.decode(data, (PoolKey, bool, uint256, address));

        BalanceDelta delta = poolManager.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -amountIn.toInt256(),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            ""
        );
        (Currency cIn, Currency cOut) = zeroForOne ? (key.currency0, key.currency1) : (key.currency1, key.currency0);
        (int128 dIn, int128 dOut) = zeroForOne ? (delta.amount0(), delta.amount1()) : (delta.amount1(), delta.amount0());
        // Exact input: the account owes tokenIn and receives tokenOut. Anything else is refused.
        if (dIn > 0 || dOut < 0) revert UnexpectedDelta();
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 paid = uint256(uint128(-dIn)); // dIn <= 0, and -int128.min reverts
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 out = uint256(uint128(dOut)); // dOut >= 0

        poolManager.sync(cIn);
        _transfer(Currency.unwrap(cIn), address(poolManager), paid);
        poolManager.settle();
        if (out != 0) poolManager.take(cOut, recipient, out);
        return abi.encode(paid, out);
    }

    function _swap(PoolKey calldata key, Intent calldata intent) internal returns (uint256 paid, uint256 out) {
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        bool zeroForOne;
        if (intent.tokenIn == c0 && intent.tokenOut == c1) zeroForOne = true;
        else if (intent.tokenIn == c1 && intent.tokenOut == c0) zeroForOne = false;
        else revert TokensNotInPool();
        if (c0 == address(0)) revert TokensNotInPool(); // ERC-20 pools only (WETH, not native ETH)

        bytes memory result = poolManager.unlock(abi.encode(key, zeroForOne, intent.amountIn, intent.recipient));
        (paid, out) = abi.decode(result, (uint256, uint256));
    }

    // ---------------------------------------------------------------- internals

    function _agentKey(bytes32 agentNode) internal view returns (bytes32) {
        if (agentNode == OWNER_NODE || ens.owner(agentNode) != address(this)) revert UnknownAgent(agentNode);
        bytes memory pk = resolver.data(agentNode, AxionKeys.PQ_KEY);
        if (pk.length != 32) revert UnknownAgent(agentNode);
        // forge-lint: disable-next-line(unsafe-typecast)
        return bytes32(pk); // length checked above
    }

    function _verify(bytes32 publicKey, bytes32 digest, bytes calldata signature) internal view {
        if (!verifier.verify(publicKey, INTENT_CONTEXT, abi.encodePacked(digest), signature)) {
            revert BadSignature();
        }
    }

    function _useNonce(bytes32 signer, uint64 nonce) internal {
        uint64 expected = nonces[signer];
        if (nonce != expected) revert BadNonce(expected, nonce);
        nonces[signer] = expected + 1;
    }

    function _record(bytes32 agentNode, bool buy, uint256 paid, uint256 out) internal {
        Ledger memory l = ledger(agentNode);
        if (buy) {
            l.spentToday += paid.toUint128();
            l.deployed += paid.toUint128();
        } else {
            // forge-lint: disable-next-line(unsafe-typecast)
            l.deployed = out >= l.deployed ? 0 : l.deployed - uint128(out); // out < deployed <= uint128 max
        }
        l.actionsThisHour += 1;
        _ledgers[agentNode] = l;
    }

    function _typed(bytes32 structHash) internal view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), structHash));
    }

    function _transfer(address token, address to, uint256 amount) internal {
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSelector(0xa9059cbb, to, amount));
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "transfer failed");
    }
}
