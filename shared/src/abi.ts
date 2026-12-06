import { parseAbi } from "viem";

/**
 * The parts of each contract the backend and the browser call, as viem ABIs. They mirror
 * contracts/src; the Intent and PoolKey tuples keep the Solidity field order.
 */

const INTENT = "(bytes32 agentNode, address tokenIn, address tokenOut, uint256 amountIn, uint256 minAmountOut, bytes32 poolId, address recipient, uint64 deadline, uint64 nonce, bytes32 rationaleHash)";
const POOL_KEY = "(address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)";
const CALL = "(address target, uint256 value, bytes data)";

export const accountAbi = parseAbi([
  `function execute(${INTENT} intent, ${POOL_KEY} key, bytes signature) returns (bool executed)`,
  `function check(${INTENT} intent) view returns (uint8 code, bool buy)`,
  `function executeCalls(${CALL}[] calls, uint64 nonce, uint64 deadline, bytes signature) payable`,
  "function report(bytes32 agentNode, string lastAction, bool pause, uint64 nonce, bytes signature)",
  "function nonces(bytes32 signer) view returns (uint64)",
  "function ownerKey() view returns (bytes32)",
  "function node() view returns (bytes32)",
  "function ledger(bytes32 agentNode) view returns ((uint64 day, uint64 hour, uint32 actionsThisHour, uint128 spentToday, uint128 deployed))",
  `function intentDigest(${INTENT} intent) view returns (bytes32)`,
  "event Executed(bytes32 indexed agentNode, uint64 indexed nonce, address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOut, bytes32 rationaleHash)",
  "event Rejected(bytes32 indexed agentNode, uint64 indexed nonce, uint8 code, bytes32 rationaleHash)",
  "event OwnerCallsExecuted(uint64 indexed nonce, uint256 count)",
  "event AgentReported(bytes32 indexed agentNode, uint64 indexed nonce, string lastAction, bool paused)",
  "error BadSignature()",
  "error BadNonce(uint64 expected, uint64 got)",
  "error DeadlinePassed()",
  "error UnknownAgent(bytes32 agentNode)",
  "error NoMandate(bytes32 agentNode)",
  "error AgentRevoked(bytes32 agentNode)",
  "error PoolKeyMismatch()",
  "error TokensNotInPool()",
  "error InsufficientOutput(uint256 amountOut, uint256 minAmountOut)",
  "error CallFailed(uint256 index, bytes reason)",
  "error LastActionTooLong()",
  "error UnexpectedDelta()",
]);

export const factoryAbi = parseAbi([
  "function createAccount(bytes32 publicKey, string label) returns (address account)",
  "function predict(bytes32 publicKey) view returns (address)",
  "function isAccount(address account) view returns (bool)",
  "function nodeOf(string label) view returns (bytes32)",
  "event AccountCreated(address indexed account, bytes32 indexed publicKey, bytes32 indexed node, string label)",
  "error InvalidLabel()",
  "error NameTaken()",
]);

export const resolverAbi = parseAbi([
  "function setText(bytes32 node, string key, string value)",
  "function setData(bytes32 node, string key, bytes value)",
  "function text(bytes32 node, string key) view returns (string)",
  "function data(bytes32 node, string key) view returns (bytes)",
  "function addr(bytes32 node) view returns (address)",
  "event TextChanged(bytes32 indexed node, string indexed indexedKey, string key, string value)",
  "event DataChanged(bytes32 indexed node, string indexed indexedKey, string key, bytes value)",
]);

export const ensRegistryAbi = parseAbi([
  "function owner(bytes32 node) view returns (address)",
  "function resolver(bytes32 node) view returns (address)",
  "function setSubnodeRecord(bytes32 node, bytes32 label, address owner, address resolver, uint64 ttl)",
]);

export const oracleAbi = parseAbi([
  "function quote(address tokenIn, address tokenOut, uint256 amountIn) view returns (uint256)",
]);

/** The test-network push oracle (contracts/src/oracles/FeedOracle.sol). */
export const feedOracleAbi = parseAbi([
  "function setPrices(address[] tokens, uint256[] usdPrices)",
  "function feeds(address token) view returns (uint8 decimals, bool listed, uint64 updatedAt, uint256 usdPrice)",
  "function feeder() view returns (address)",
  "function maxAge() view returns (uint256)",
]);

export const erc20Abi = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
  /** Test tokens only (local chain). */
  "function mint(address to, uint256 amount)",
]);

/** Uniswap v4 PoolManager reads used to find the pool price. */
export const poolManagerAbi = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);

/** Uniswap v4-core's PoolSwapTest router (test networks): used to keep the demo pool at the oracle price. */
export const swapRouterAbi = parseAbi([
  `function swap(${POOL_KEY} key, (bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96) params, (bool takeClaims, bool settleUsingBurn) testSettings, bytes hookData) payable returns (int256 delta)`,
]);
