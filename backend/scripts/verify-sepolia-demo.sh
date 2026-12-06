#!/usr/bin/env bash
set -euo pipefail

rpc=${SEPOLIA_RPC_URL:?Set SEPOLIA_RPC_URL to a Sepolia JSON-RPC endpoint}
account=0xc169635817b23c031c50f8dcdaba29af3179f0be
pool_manager=0xe03a1074c86cfedd5c142c4f04f1a1536e203543
resolver=0x550a3dba35a7f480fc3ee68d670bc697e11a5eea
pool=0x6d13f362fa9634e466f374117b65b622b397d5eb72ba48f267aff3d3a063d73b
agent=trader.demo-mlntsp.axion.eth
node=$(cast namehash "$agent")
execution=0x79b147a5fb2fc1972183ff64f79a996b204aa59d52dfb49ad95d742c8070d735
pause=0x0dbed32eb2961b9a0f5b8b5917a6c0f34d9a425d090c0c386874f1fd7514a227
rejection=0x66a645be05d912f2b8390bf096abc6486ff92f05d4745f96e4e50c60a796f253
executed=$(cast keccak 'Executed(bytes32,uint64,address,address,uint256,uint256,bytes32)')
rejected=$(cast keccak 'Rejected(bytes32,uint64,uint8,bytes32)')
swap=$(cast keccak 'Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)')
text_changed=$(cast keccak 'TextChanged(bytes32,string,string,string)')
status_key=$(cast keccak 'axion.status')
paused_data=$(cast abi-encode 'f(string,string)' 'axion.status' 'paused')
paused_code=$(cast abi-encode 'f(uint8)' 1)

[[ $(cast chain-id --rpc-url "$rpc") == 11155111 ]]
receipt() { cast receipt --rpc-url "$rpc" --json "$1"; }

allowed=$(receipt "$execution")
changed=$(receipt "$pause")
blocked=$(receipt "$rejection")

jq -e --arg account "$account" --arg manager "$pool_manager" --arg node "$node" \
  --arg executed "$executed" --arg swap "$swap" --arg pool "$pool" '
    .status == "0x1" and
    any(.logs[]; (.address | ascii_downcase) == $account and .topics[0] == $executed and .topics[1] == $node) and
    any(.logs[]; (.address | ascii_downcase) == $manager and .topics[0] == $swap and .topics[1] == $pool)
  ' <<< "$allowed" >/dev/null
jq -e --arg resolver "$resolver" --arg event "$text_changed" --arg node "$node" \
  --arg status_key "$status_key" --arg paused_data "$paused_data" '
    .status == "0x1" and
    any(.logs[]; (.address | ascii_downcase) == $resolver and .topics == [$event, $node, $status_key] and .data == $paused_data)
  ' <<< "$changed" >/dev/null
jq -e --arg account "$account" --arg node "$node" --arg rejected "$rejected" \
  --arg paused_code "$paused_code" --arg executed "$executed" --arg swap "$swap" '
    .status == "0x1" and
    any(.logs[]; (.address | ascii_downcase) == $account and .topics[0] == $rejected and .topics[1] == $node and (.data | startswith($paused_code))) and
    all(.logs[]; .topics[0] != $swap and .topics[0] != $executed)
  ' <<< "$blocked" >/dev/null
printf '%s\n' "PASS $agent" "Executed + PoolManager Swap: $execution" "ENS status set to paused: $pause" "Rejected(STATUS_PAUSED), no Swap: $rejection"
