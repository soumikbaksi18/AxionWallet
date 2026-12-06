import {
  accountAbi,
  type Deployment,
  ensRegistryAbi,
  erc20Abi,
  oracleAbi,
  parseStatus,
  resolverAbi,
  type AgentStatus,
  type Ledger,
} from '@axion/shared';
import {
  type Address,
  type Hex,
  keccak256,
  encodePacked,
  type PublicClient,
  zeroAddress,
} from 'viem';

/** Read-only views of Axion contracts, shared by the services that need them. */

export async function isDeployed(
  client: PublicClient,
  account: Address,
): Promise<boolean> {
  const code = await client.getCode({ address: account });
  return !!code && code !== '0x';
}

export async function balances(
  client: PublicClient,
  d: Deployment,
  owner: Address,
) {
  const [usdc, weth] = await Promise.all([
    client.readContract({
      address: d.usdc,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [owner],
    }),
    client.readContract({
      address: d.weth,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [owner],
    }),
  ]);
  return { usdc, weth };
}

export function nonceOf(
  client: PublicClient,
  account: Address,
  signer: Hex,
): Promise<bigint> {
  return client.readContract({
    address: account,
    abi: accountAbi,
    functionName: 'nonces',
    args: [signer],
  });
}

/** The account's on-chain ledger for an agent, in the shape @axion/shared's policy uses. */
export async function ledgerOf(
  client: PublicClient,
  account: Address,
  agentNode: Hex,
): Promise<Ledger> {
  const l = await client.readContract({
    address: account,
    abi: accountAbi,
    functionName: 'ledger',
    args: [agentNode],
  });
  return {
    day: l.day,
    hour: l.hour,
    actionsThisHour: l.actionsThisHour,
    spentToday: l.spentToday,
    deployed: l.deployed,
  };
}

export function quote(
  client: PublicClient,
  d: Deployment,
  tokenIn: Address,
  tokenOut: Address,
  amountIn: bigint,
): Promise<bigint> {
  return client.readContract({
    address: d.oracle,
    abi: oracleAbi,
    functionName: 'quote',
    args: [tokenIn, tokenOut, amountIn],
  });
}

/** USD per ETH from the on-chain oracle. */
export async function oracleEthPrice(
  client: PublicClient,
  d: Deployment,
): Promise<number> {
  return Number(await quote(client, d, d.weth, d.usdc, 10n ** 18n)) / 1e6;
}

export async function ensOwner(
  client: PublicClient,
  d: Deployment,
  node: Hex,
): Promise<Address> {
  return client.readContract({
    address: d.ens,
    abi: ensRegistryAbi,
    functionName: 'owner',
    args: [node],
  });
}

export async function nameAvailable(
  client: PublicClient,
  d: Deployment,
  label: string,
): Promise<boolean> {
  const node = keccak256(
    encodePacked(
      ['bytes32', 'bytes32'],
      [d.rootNode, keccak256(new TextEncoder().encode(label))],
    ),
  );
  return (await ensOwner(client, d, node)) === zeroAddress;
}

export async function agentStatus(
  client: PublicClient,
  d: Deployment,
  agentNode: Hex,
): Promise<AgentStatus> {
  const text = await client.readContract({
    address: d.resolver,
    abi: resolverAbi,
    functionName: 'text',
    args: [agentNode, 'axion.status'],
  });
  return parseStatus(text);
}
