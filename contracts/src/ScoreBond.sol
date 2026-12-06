// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {AxionKeys} from "./AxionTypes.sol";
import {AxionResolver} from "./AxionResolver.sol";
import {IENS} from "./interfaces/IENS.sol";

interface IAccountFactory {
    function isAccount(address account) external view returns (bool);
}

/// @dev ERC-8004 Validation Registry, the one call ScoreBond makes to it.
interface IValidationRegistry {
    function validationResponse(
        bytes32 requestHash,
        uint8 response,
        string calldata responseURI,
        bytes32 responseHash,
        string calldata tag
    ) external;
}

/// @title ScoreBond
/// @notice An agent's track record, posted with a bond and settled by re-execution.
/// An Auditor (any Axion account except the agent's own) posts a score for a block range with a
/// bond. The score is the output of the open scorer (shared/src/score.ts) over the agent's
/// on-chain events, so anyone can recompute it. During the challenge window anyone may challenge
/// with a matching bond; a committee of Axion accounts then votes on which side is right.
/// A score nobody disproves becomes final: it is written to the agent's `axion.score` record
/// and sets the fee tier AxionAgentHook charges the agent's account.
/// @dev No owner, no admin and no upgrade path. Every address is fixed at deployment.
contract ScoreBond is IUnlockCallback {
    enum State {
        None,
        Posted, // inside or past the window, never challenged
        Challenged, // waiting for the committee
        Cleared, // challenged and found correct
        Final,
        Slashed, // challenged and found wrong
        Expired // challenged and never resolved

    }

    struct Score {
        bytes32 agent;
        address account; // owner of the agent's name when the score was posted
        address poster;
        address challenger;
        uint64 b0;
        uint64 b1;
        uint64 postedAt;
        uint64 challengedAt;
        uint8 tier;
        State state;
        uint8 votesWrong;
        uint8 votesRight;
        bytes32 scoreHash; // keccak256 of the payload; the payload itself is in ScorePosted
    }

    struct Standing {
        uint8 tier;
        uint64 finalizedAt;
        uint64 b1;
        uint256 scoreId;
    }

    uint8 internal constant MAX_TIER = 2;
    uint256 internal constant MAX_PAYLOAD_BYTES = 512;
    /// @notice A challenge the committee leaves unresolved this long can be closed by anyone.
    uint256 public constant RESOLVE_TIMEOUT = 7 days;
    uint256 internal constant CHALLENGER_SHARE_BPS = 7000;

    IAccountFactory public immutable factory;
    IENS public immutable ens;
    AxionResolver public immutable resolver;
    IPoolManager public immutable poolManager;
    /// @notice ERC-8004 Validation Registry, or zero when there is none on this chain.
    IValidationRegistry public immutable validationRegistry;
    address public immutable bondToken;
    uint256 public immutable bond;
    /// @notice Seconds after posting during which a score can be challenged.
    uint256 public immutable window;
    /// @notice A final score older than this counts as no score.
    uint256 public immutable maxAge;
    uint8 public immutable threshold;

    // The pool whose LPs receive 30% of a slashed bond.
    Currency internal immutable currency0;
    Currency internal immutable currency1;
    uint24 internal immutable poolFee;
    int24 internal immutable tickSpacing;
    IHooks internal immutable hooks;

    mapping(address => bool) public isCommittee;

    uint256 public scoreCount;
    mapping(uint256 scoreId => Score) internal _scores;
    mapping(uint256 scoreId => mapping(address member => bool)) public voted;
    /// @notice The agent's score that is posted but not yet final, slashed or expired.
    mapping(bytes32 agent => uint256 scoreId) public openScore;
    mapping(bytes32 agent => Standing) public standing;
    /// @notice The hook sees the swapping account, not the agent, so the fee tier is kept per
    /// account: the most recently finalized score of any of its agents.
    mapping(address account => Standing) public accountStanding;
    /// @notice Auditors whose score was proven wrong. They cannot post again.
    mapping(address poster => bool) public slashed;
    /// @notice ERC-8004 validation request to answer when the agent's score is finalized.
    mapping(bytes32 agent => bytes32 requestHash) public validationRequest;
    /// @notice A slashed LP share that could not be donated yet (see `donate`).
    uint256 public pendingDonation;

    event ScorePosted(
        uint256 indexed scoreId,
        bytes32 indexed agent,
        address indexed poster,
        uint64 b0,
        uint64 b1,
        uint8 tier,
        string payload
    );
    event ScoreChallenged(uint256 indexed scoreId, address indexed challenger);
    event Voted(uint256 indexed scoreId, address indexed member, bool wrong);
    event ScoreSlashed(uint256 indexed scoreId, address indexed challenger, uint256 toChallenger, uint256 toLps);
    event ScoreCleared(uint256 indexed scoreId);
    event ScoreFinalized(uint256 indexed scoreId, bytes32 indexed agent, address indexed account, uint8 tier);
    event ScoreExpired(uint256 indexed scoreId);
    event Donated(uint256 amount);
    event CommitteeSet(address[] members, uint8 threshold);

    error NotAxionAccount();
    error PosterSlashed();
    error SelfScore();
    error UnknownAgent();
    error BadRange();
    error BadTier();
    error BadPayload();
    error ScoreOpen();
    error WrongState();
    error WindowClosed();
    error WindowOpen();
    error NotCommittee();
    error AlreadyVoted();
    error NotAgentOwner();
    error NotPoolManager();
    error TooEarly();
    error BadConfig();
    error TransferFailed();

    constructor(
        IAccountFactory factory_,
        IENS ens_,
        AxionResolver resolver_,
        IPoolManager poolManager_,
        PoolKey memory pool,
        address bondToken_,
        uint256 bond_,
        uint256 window_,
        uint256 maxAge_,
        address[] memory committee_,
        uint8 threshold_,
        IValidationRegistry validationRegistry_
    ) {
        bool inPool = Currency.unwrap(pool.currency0) == bondToken_ || Currency.unwrap(pool.currency1) == bondToken_;
        if (!inPool || bond_ == 0 || window_ == 0 || threshold_ == 0 || threshold_ > committee_.length) {
            revert BadConfig();
        }
        factory = factory_;
        ens = ens_;
        resolver = resolver_;
        poolManager = poolManager_;
        (currency0, currency1, poolFee, tickSpacing, hooks) =
            (pool.currency0, pool.currency1, pool.fee, pool.tickSpacing, pool.hooks);
        bondToken = bondToken_;
        bond = bond_;
        window = window_;
        maxAge = maxAge_;
        threshold = threshold_;
        validationRegistry = validationRegistry_;
        for (uint256 i; i < committee_.length; ++i) {
            if (committee_[i] == address(0) || isCommittee[committee_[i]]) revert BadConfig();
            isCommittee[committee_[i]] = true;
        }
        emit CommitteeSet(committee_, threshold_);
    }

    // ---------------------------------------------------------------- posting and challenging

    /// @notice Posts a score for `agent` over blocks [b0, b1], with a bond.
    /// @param payload The scorer's canonical output. Its hash is the score's identity, and the
    /// text is what `axion.score` will hold once final.
    /// @param tier 0 low, 1 fair, 2 high. Part of the scorer's output, so a wrong tier is as
    /// challengeable as a wrong payload.
    function postScore(bytes32 agent, uint64 b0, uint64 b1, uint8 tier, string calldata payload)
        external
        returns (uint256 scoreId)
    {
        if (!factory.isAccount(msg.sender)) revert NotAxionAccount();
        if (slashed[msg.sender]) revert PosterSlashed();
        address account = ens.owner(agent);
        if (!factory.isAccount(account)) revert UnknownAgent();
        if (account == msg.sender) revert SelfScore();
        if (b0 >= b1 || b1 >= block.number || b1 <= standing[agent].b1) revert BadRange();
        if (tier > MAX_TIER) revert BadTier();
        if (bytes(payload).length == 0 || bytes(payload).length > MAX_PAYLOAD_BYTES) revert BadPayload();
        if (openScore[agent] != 0) revert ScoreOpen();

        scoreId = ++scoreCount;
        Score storage s = _scores[scoreId];
        (s.agent, s.account, s.poster) = (agent, account, msg.sender);
        // forge-lint: disable-next-line(unsafe-typecast)
        (s.b0, s.b1, s.postedAt) = (b0, b1, uint64(block.timestamp));
        (s.tier, s.state) = (tier, State.Posted);
        s.scoreHash = keccak256(bytes(payload));
        openScore[agent] = scoreId;
        _pull(msg.sender, bond);
        emit ScorePosted(scoreId, agent, msg.sender, b0, b1, tier, payload);
    }

    /// @notice Disputes a posted score, with a matching bond. One challenge per score.
    function challenge(uint256 scoreId) external {
        Score storage s = _scores[scoreId];
        if (s.state != State.Posted) revert WrongState();
        if (block.timestamp >= s.postedAt + window) revert WindowClosed();
        s.challenger = msg.sender;
        // forge-lint: disable-next-line(unsafe-typecast)
        s.challengedAt = uint64(block.timestamp);
        s.state = State.Challenged;
        _pull(msg.sender, bond);
        emit ScoreChallenged(scoreId, msg.sender);
    }

    /// @notice A committee member's verdict on a challenged score, after re-running the scorer.
    /// The score is settled as soon as either side has `threshold` votes.
    /// @param wrong True when the posted score does not match the scorer's output.
    function vote(uint256 scoreId, bool wrong) external {
        // A member must be an Axion account, so every verdict carries an SLH-DSA signature.
        if (!isCommittee[msg.sender] || !factory.isAccount(msg.sender)) revert NotCommittee();
        Score storage s = _scores[scoreId];
        if (s.state != State.Challenged) revert WrongState();
        if (voted[scoreId][msg.sender]) revert AlreadyVoted();
        voted[scoreId][msg.sender] = true;
        emit Voted(scoreId, msg.sender, wrong);

        if (wrong) {
            if (++s.votesWrong == threshold) _slash(scoreId, s);
        } else if (++s.votesRight == threshold) {
            // The score stands: the challenger's bond goes to the poster.
            s.state = State.Cleared;
            _push(s.poster, bond);
            emit ScoreCleared(scoreId);
        }
    }

    /// @notice Makes an unchallenged or cleared score final once its window has passed.
    /// @param payload The payload from the score's ScorePosted event; only its hash is stored.
    function finalize(uint256 scoreId, string calldata payload) external {
        Score storage s = _scores[scoreId];
        if (s.state != State.Posted && s.state != State.Cleared) revert WrongState();
        if (keccak256(bytes(payload)) != s.scoreHash) revert BadPayload();
        if (block.timestamp < s.postedAt + window) revert WindowOpen();
        s.state = State.Final;
        delete openScore[s.agent];
        // forge-lint: disable-next-line(unsafe-typecast)
        Standing memory st = Standing(s.tier, uint64(block.timestamp), s.b1, scoreId);
        standing[s.agent] = st;
        accountStanding[s.account] = st;
        resolver.setText(s.agent, AxionKeys.SCORE, payload);
        _push(s.poster, bond);
        emit ScoreFinalized(scoreId, s.agent, s.account, s.tier);

        bytes32 request = validationRequest[s.agent];
        if (address(validationRegistry) != address(0) && request != bytes32(0)) {
            // Best effort: a registry that refuses the response must not block the score.
            try validationRegistry.validationResponse(request, s.tier * 50, "", s.scoreHash, AxionKeys.SCORE) {}
                catch {}
        }
    }

    /// @notice Closes a challenge the committee never resolved: both bonds go back, no score.
    function expire(uint256 scoreId) external {
        Score storage s = _scores[scoreId];
        if (s.state != State.Challenged) revert WrongState();
        if (block.timestamp < s.challengedAt + RESOLVE_TIMEOUT) revert TooEarly();
        s.state = State.Expired;
        delete openScore[s.agent];
        _push(s.poster, bond);
        _push(s.challenger, bond);
        emit ScoreExpired(scoreId);
    }

    /// @notice The agent's account names the ERC-8004 validation request (with this contract as
    /// validator) that its next final score should answer.
    function setValidationRequest(bytes32 agent, bytes32 requestHash) external {
        if (ens.owner(agent) != msg.sender) revert NotAgentOwner();
        validationRequest[agent] = requestHash;
    }

    /// @notice Retries a donation to the pool's LPs that failed (e.g. no liquidity in range).
    function donate() external {
        uint256 amount = pendingDonation;
        pendingDonation = 0;
        poolManager.unlock(abi.encode(amount));
        emit Donated(amount);
    }

    // ---------------------------------------------------------------- views

    function scores(uint256 scoreId) external view returns (Score memory) {
        return _scores[scoreId];
    }

    /// @notice The agent's standing.
    /// @return tier The tier of its final score; 0 when there is none or it is too old.
    /// @return scored True when a final score exists and is not older than `maxAge`.
    /// @return pending True when a score is posted and not yet settled.
    function status(bytes32 agent) external view returns (uint8 tier, bool scored, bool pending) {
        (tier, scored) = _fresh(standing[agent]);
        pending = openScore[agent] != 0;
    }

    /// @notice What AxionAgentHook reads on every swap: one storage slot, no ENS.
    function feeTier(address account) external view returns (uint8 tier, bool scored) {
        return _fresh(accountStanding[account]);
    }

    function _fresh(Standing memory st) internal view returns (uint8, bool) {
        if (st.finalizedAt == 0 || block.timestamp > st.finalizedAt + maxAge) return (0, false);
        return (st.tier, true);
    }

    // ---------------------------------------------------------------- slashing

    function _slash(uint256 scoreId, Score storage s) internal {
        s.state = State.Slashed;
        delete openScore[s.agent];
        slashed[s.poster] = true;
        uint256 toChallenger = bond * CHALLENGER_SHARE_BPS / 10_000;
        uint256 toLps = bond - toChallenger;
        _push(s.challenger, bond + toChallenger);
        try poolManager.unlock(abi.encode(toLps)) {
            emit Donated(toLps);
        } catch {
            pendingDonation += toLps;
        }
        emit ScoreSlashed(scoreId, s.challenger, toChallenger, toLps);
    }

    /// @dev Donates `amount` of the bond token to the pool's in-range LPs.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        uint256 amount = abi.decode(data, (uint256));
        bool is0 = Currency.unwrap(currency0) == bondToken;
        poolManager.donate(
            PoolKey(currency0, currency1, poolFee, tickSpacing, hooks), is0 ? amount : 0, is0 ? 0 : amount, ""
        );
        poolManager.sync(is0 ? currency0 : currency1);
        _push(address(poolManager), amount);
        poolManager.settle();
        return "";
    }

    function _pull(address from, uint256 amount) internal {
        // transferFrom(address,address,uint256)
        (bool ok, bytes memory ret) = bondToken.call(abi.encodeWithSelector(0x23b872dd, from, address(this), amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    function _push(address to, uint256 amount) internal {
        // transfer(address,uint256)
        (bool ok, bytes memory ret) = bondToken.call(abi.encodeWithSelector(0xa9059cbb, to, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }
}
