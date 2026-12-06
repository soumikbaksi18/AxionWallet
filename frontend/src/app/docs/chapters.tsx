import type { ReactNode } from "react";
import Link from "next/link";
import { CopyButton } from "@/components/ui/bits";
import sepolia from "../../../../contracts/deployments/sepolia.json";
import styles from "./docs.module.css";

export { sepolia };

export const REPOSITORY = "https://github.com/soumikbaksi18/AxionWallet";
export const DEMO_AGENT = "trader.demo-mlntsp.axion.eth";
export const DEMO_LINK = `/verify?name=${DEMO_AGENT}`;

const API_ORIGIN = "https://axionwallet-demo-api.azurewebsites.net";
const EXPLORER = "https://sepolia.etherscan.io";

const contracts = [
  ["AxionAccount implementation", sepolia.implementation],
  ["Factory", sepolia.factory],
  ["SLH-DSA verifier", sepolia.verifier],
  ["ENS subname registry", sepolia.ens],
  ["ENS resolver", sepolia.resolver],
  ["Policy", sepolia.policy],
  ["Uniswap v4 PoolManager", sepolia.poolManager],
  ["ScoreBond", sepolia.scoreBond],
  ["Dynamic fee hook", sepolia.hook],
  ["Demo feed oracle", sepolia.oracle],
  ["Test USDC", sepolia.usdc],
  ["Test WETH", sepolia.weth],
] as const;

const receipts = [
  ["Executed", "Agent swap through the legacy v4 pool", "0x79b147a5fb2fc1972183ff64f79a996b204aa59d52dfb49ad95d742c8070d735"],
  ["Paused", "Owner updates axion.status in ENS", "0x0dbed32eb2961b9a0f5b8b5917a6c0f34d9a425d090c0c386874f1fd7514a227"],
  ["Rejected", "Follow-up intent returns STATUS_PAUSED", "0x66a645be05d912f2b8390bf096abc6486ff92f05d4745f96e4e50c60a796f253"],
] as const;

function Source({ path, children }: { path: string; children: ReactNode }) {
  return <a href={`${REPOSITORY}/blob/main/${path}`}>{children}</a>;
}

function ReferenceTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: readonly string[];
  rows: readonly (readonly ReactNode[])[];
}) {
  return (
    <table className={styles.table}>
      <caption>{caption}</caption>
      <thead>
        <tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map(([label, ...cells], i) => (
          <tr key={i}>
            <th scope="row">{label}</th>
            {cells.map((cell, j) => <td key={j}>{cell}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CodeSample({ label, command }: { label: string; command: string }) {
  return (
    <figure className={`panel ${styles.codeSample}`}>
      <figcaption className={`panel-head ${styles.codeHeader}`}>
        {label}
        <CopyButton value={command} label={`Copy ${label.toLowerCase()}`} className="min-h-11 px-2" />
      </figcaption>
      <pre><code>{command}</code></pre>
    </figure>
  );
}

export const chapters = [
  {
    id: "getting-started",
    title: "Get started",
    content: (
      <>
        <p>
          Axion is a smart-contract wallet with a separate key for each trading agent. The owner signs account
          actions and controls the agent’s mandate. The agent proposes trades within that mandate, and the
          account enforces it before settling through Uniswap v4.
        </p>
        <ol>
          <li>
            <Link href={DEMO_LINK}>Open the public demo</Link> and inspect the agent’s name, status, permitted pool,
            and account events. The verifier is available without sign-in.
          </li>
          <li>
            <Link href="/create">Create or import a wallet</Link> on the web, or install it from the{" "}
            <Link href="/extension">browser extension page</Link>. Keep the recovery phrase offline.
          </li>
          <li>
            Open <Link href="/agent">Agent</Link>, review the strategy and size limits, and start with paper trading.
            To exercise live execution and change ENS records, use a write-enabled deployment such as the{" "}
            <a href="#local-development">local Anvil setup</a>.
          </li>
        </ol>
        <p>
          Use the <a href={`${API_ORIGIN}/chain`}>hosted chain endpoint</a> to check the deployment and whether its
          relayer is enabled. A hosted verifier can read Sepolia while <code>live</code> is <code>false</code>.
        </p>
      </>
    ),
  },
  {
    id: "wallet-and-keys",
    title: "Wallet and keys",
    content: (
      <>
        <p>
          The browser derives the owner’s SLH-DSA-SHA2-128s signing key from a 24-word recovery phrase.
          The encrypted vault stays in browser storage. The unlocked key lives in the app’s signing worker.
          The factory derives the account’s CREATE2 address from the public key, so the address is known before deployment.
        </p>
        <ReferenceTable caption="Who can authorize an action" columns={["Actor", "Authority"]} rows={[
          ["Owner", "Authorizes account calls, owner swaps, and agent record changes with an owner signature."],
          ["Agent", "Signs its own scoped trade intents and reports. Its mandate governs every agent trade."],
          ["Relayer", "Pays gas and submits signed payloads. The account requires the relevant owner or agent signature."],
          ["Smart account", "Checks the signing context, nonce, and policy, then executes the authorized action."],
        ]} />
        <p>
          The account implements ERC-1271 so other contracts can verify owner signatures. Axion uses separate contexts
          for sign-in, intents, agent reports, and ERC-1271. See the <Source path="shared/src/keys.ts">shared signing code</Source>{" "}
          and <Source path="contracts/src/AxionAccount.sol">account contract</Source>.
        </p>
        <p>
          SLH-DSA-SHA2-128s signatures are 7,856 bytes. A standalone Sepolia verification used 774,958 gas.
          Full transaction cost varies with calldata and the calls made by the account.{" "}
          <a href={`${EXPLORER}/tx/0xb46754f3febfdf1ec45b36089626560c2191d57c7bf7ae08af2512628fc97dea`}>
            Inspect the verification receipt
          </a>.
        </p>
      </>
    ),
  },
  {
    id: "agents-and-ens",
    title: "Agents and ENS",
    content: (
      <>
        <p>
          The planner creates a structured plan from market data and deterministic strategies. The trading loop turns
          the plan into structured intents. It starts in paper mode and uses owner-signed setup calls when taken live.
        </p>
        <ReferenceTable caption="Default trading mandate" columns={["Control", "Default"]} rows={[
          ["Daily spend", "$50"],
          ["Allocation", "$250"],
          ["Assets and pool", "Test USDC and WETH, one allowlisted Uniswap v4 pool"],
          ["Slippage ceiling", "1% against the oracle quote"],
          ["Rate and expiry", "6 actions per hour, 7-day expiry"],
        ]} />
        <p>
          Axion accounts own subnames under the Sepolia ENSv2 root <code>{sepolia.rootName}</code>. Axion’s registry and
          resolver provide wildcard resolution for account names and agents such as <code>trader.alice.axion.eth</code>.
          The smart account reads the agent’s current records before each trade.
        </p>
        <ReferenceTable caption="Authority records" columns={["Record", "Purpose", "Writer"]} rows={[
          [<code key="pq">axion.pqkey</code>, "Agent verification key", "Owner"],
          [<code key="policy">axion.policy</code>, "Trading mandate", "Owner"],
          [<code key="status">axion.status</code>, "Active, paused, or revoked", "Owner. Agent may self-pause."],
          [<code key="model">axion.model</code>, "Model label", "Owner"],
          [<code key="action">axion.lastAction</code>, "Latest signed agent report", "Agent"],
          [<code key="score">axion.score</code>, "Finalized score", "ScoreBond"],
        ]} />
        <p>
          New agent setup can also publish a web endpoint, ERC-8004 registry link, chain-scoped account consent,
          and payment preferences using the relevant ENSIP formats. The verifier checks both sides of the registry
          link and asks the listed Axion account to validate consent via ERC-1271. The historical demo predates
          these profile records. See <Source path="README.md#ens-integration-where-to-look">ENS integration call sites</Source>.
        </p>
      </>
    ),
  },
  {
    id: "trade-execution",
    title: "Trade execution",
    content: (
      <>
        <ol>
          <li>
            The agent signs an EIP-712 digest using SLH-DSA. The digest binds the account, chain, agent, tokens,
            pool, recipient, input amount, minimum output, deadline, nonce, and rationale hash.
          </li>
          <li>
            <code>AxionAccount.execute</code> verifies the signature and nonce and checks that the pool key hashes
            to the signed pool ID. <code>AxionPolicy</code> checks status, expiry, deadline, assets, pool, recipient,
            rate limits, budgets, and the oracle price floor.
          </li>
          <li>
            The account calls <code>PoolManager.unlock</code>. Its callback swaps, settles the input, and sends the
            output to the authorized recipient. The account enforces minimum output and emits <code>Executed</code>.
          </li>
        </ol>
        <p>
          A policy rejection emits <code>Rejected(code)</code> and can appear in a successful transaction receipt.
          A bad signature, wrong nonce, malformed pool key, or insufficient output can revert the transaction.
          Use the account events to distinguish a filled trade from a blocked one.
        </p>
        <p>
          Read <Source path="contracts/src/AxionAccount.sol#L148">execution</Source>,{" "}
          <Source path="contracts/src/AxionPolicy.sol#L32">policy checks</Source>, and{" "}
          <Source path="contracts/src/AxionAccount.sol#L270">Uniswap settlement</Source>.
        </p>
      </>
    ),
  },
  {
    id: "scoring-and-fees",
    title: "Scoring and fees",
    content: (
      <>
        <p>
          The public scorer uses a specified block range, Axion account events, transaction receipts, and oracle
          prices. It calculates trading P&amp;L, drawdown, win rate, rejections, and gas using integer arithmetic.
          Reviewers can rerun the same score from public chain data.
        </p>
        <p>
          A ScoreBond auditor posts a 25 USDC test-token bond. Challenges use a matching bond within the one-hour
          window. Three votes from a five-account committee resolve a challenge. An upheld challenge sends 70%
          of the slashed bond to the challenger and donates 30% to the pool’s liquidity providers.
        </p>
        <ReferenceTable caption="LP fees in the hooked pool" columns={["Final score", "LP fee"]} rows={[
          ["High tier", "0.05%"],
          ["Fair tier", "0.15%"],
          ["Low, missing, or expired", "0.30%"],
        ]} />
        <p>
          The hook reads the standing of the swapping account from ScoreBond. Scores are valid for seven days.
          The hook, ScoreBond, and its dynamic-fee pool are deployed on Sepolia. The README records the full
          challenge and finalization flow as tested on a Sepolia fork. The older public demo used the fixed-fee pool.
        </p>
        <p>
          See the <Source path="shared/src/score.ts">scoring implementation</Source>,{" "}
          <Source path="contracts/src/ScoreBond.sol">ScoreBond contract</Source>, and{" "}
          <Source path="contracts/src/AxionAgentHook.sol">fee hook</Source>.
        </p>
      </>
    ),
  },
  {
    id: "security-model",
    title: "Security model",
    content: (
      <>
        <ul>
          <li>
            <strong>Account authority.</strong> Owner and agent authority uses SLH-DSA signatures. Relaying still
            uses an ordinary Ethereum account for fees, and Ethereum supplies transaction inclusion and consensus.
          </li>
          <li>
            <strong>Limited delegation.</strong> The agent can spend inside its current mandate. Review the allocation,
            daily cap, tokens, expiry, and slippage before signing. The owner can revoke the key or pause the name.
          </li>
          <li>
            <strong>Demo dependencies.</strong> The Sepolia tokens are mintable test assets. The feed has an authorized
            updater and the optional pool keeper can reprice the demo pool. Treat those dependencies as part of the demo’s trust model.
          </li>
          <li>
            <strong>Browser extension.</strong> The extension frames Axion’s web app. The app’s origin holds the vault
            and signs in its worker. Closing the popup ends that worker session.
          </li>
        </ul>
        <p>
          Rejection events identify which rule fired. For examples, see the{" "}
          <Source path="README.md#threat-model-and-mitre-atlas">threat model</Source> and{" "}
          <Source path="extension/README.md#security-notes">extension security notes</Source>.
        </p>
      </>
    ),
  },
  {
    id: "sepolia",
    title: "Sepolia reference",
    content: (
      <>
        <p>
          Chain ID <code>{sepolia.chainId}</code> · root <code>{sepolia.rootName}</code> · deployment starts at
          block <code>{sepolia.startBlock}</code>. Contract addresses below come from the{" "}
          <Source path="contracts/deployments/sepolia.json">deployment manifest</Source>.
        </p>
        <ReferenceTable caption="Public demo receipts" columns={["Outcome", "Evidence"]} rows={receipts.map(([outcome, label, hash]) => [
          outcome, <a key={hash} href={`${EXPLORER}/tx/${hash}`}>{label}</a>,
        ])} />
        <ReferenceTable caption="Deployment addresses" columns={["Contract or token", "Sepolia explorer"]} rows={contracts.map(([name, address]) => [
          name, <a key={address} href={`${EXPLORER}/address/${address}`}><code>{address}</code></a>,
        ])} />
        <ReferenceTable caption="Uniswap v4 pools" columns={["Pool", "ID"]} rows={[
          ["Current dynamic-fee pool", <code key="current">{sepolia.poolId}</code>],
          ["Legacy fixed-fee pool, 30 bps", <code key="legacy">{sepolia.legacyPoolId}</code>],
        ]} />
        <p>
          The public demo was a scripted run against the legacy pool. The{" "}
          <Source path="SEPOLIA.md">Sepolia runbook</Source> covers ENS registration, deploy configuration, live
          execution, and the separate ScoreBond flow.
        </p>
      </>
    ),
  },
  {
    id: "local-development",
    title: "Local development",
    content: (
      <>
        <p>
          Use Node.js 24 and Foundry. Run the commands from the repository root. The backend defaults to port
          4000 and the frontend to port 3000.
        </p>
        <CodeSample label="Dependencies" command={`npm --prefix shared ci
npm --prefix shared run build
npm --prefix contracts ci
npm --prefix backend ci
npm --prefix frontend ci`} />
        <p>Start Anvil in its own terminal, then deploy the local fixture from another terminal.</p>
        <CodeSample label="Local chain" command="anvil --host 127.0.0.1 --port 8545 --chain-id 31337" />
        <CodeSample label="Fixture deployment" command={`export LIVE_RPC_URL=http://127.0.0.1:8545
sender=$(cast rpc --rpc-url "$LIVE_RPC_URL" eth_accounts | jq -er '.[0]')
(cd contracts && forge script script/DeployLocal.s.sol \\
  --rpc-url "$LIVE_RPC_URL" --broadcast --unlocked --sender "$sender")`} />
        <p>
          Create <code>backend/.env</code> from the <Source path="backend/.env.example">backend example</Source> if
          it does not exist. Use <code>CHAIN_ID=31337</code> and <code>RPC_URL=http://127.0.0.1:8545</code>.
          Set <code>RELAYER_PRIVATE_KEY</code> to Anvil’s first test-only key to enable live execution.
          Start each service in its own terminal, then visit <code>http://localhost:3000</code>.
        </p>
        <CodeSample label="Backend" command="npm --prefix backend run start:dev" />
        <CodeSample label="Frontend" command="npm --prefix frontend run dev" />
        <CodeSample label="Tests" command={`npm --prefix shared test
(cd contracts && forge test)
npm --prefix backend test
LIVE_RPC_URL=http://127.0.0.1:8545 npm --prefix backend run test:e2e`} />
        <p>
          For a remote backend, configure <code>NEXT_PUBLIC_API_URL</code> in the frontend and match{" "}
          <code>AUTH_DOMAIN</code> and <code>CORS_ORIGINS</code> on the backend. The{" "}
          <Source path="backend/AZURE.md">Azure runbook</Source> covers deployment, health checks, and rollback.
        </p>
      </>
    ),
  },
  {
    id: "public-api",
    title: "Public API",
    content: (
      <>
        <p>The hosted backend exposes the following read-only routes without an access token.</p>
        <ReferenceTable caption="Read-only endpoints" columns={["Request", "Returns"]} rows={[
          [<code key="health">GET /health</code>, "Database health and the release revision when packaged."],
          [<code key="chain">GET /chain</code>, "Chain ID, deployment settings, and status of the relayer."],
          [<code key="verify">GET /verify/:name</code>, "ENS owner, agent records, mandate, and recent indexed actions."],
          [<code key="scores">GET /scores/:id</code>, "A ScoreBond entry when enabled, identified by its numeric ID."],
        ]} />
        <CodeSample label="Verifier request" command={`curl --fail --silent --show-error \\
  '${API_ORIGIN}/verify/${DEMO_AGENT}'`} />
        <p>
          For authenticated operations, the browser signs a host-bound challenge via <code>POST /auth/challenge</code>{" "}
          and <code>POST /auth/verify</code>. Use the <Source path="backend/src/chain/account.controller.ts">chain routes</Source>{" "}
          and <Source path="backend/src/auth/auth.controller.ts">auth routes</Source> for request definitions.
        </p>
      </>
    ),
  },
] satisfies { id: string; title: string; content: ReactNode }[];
