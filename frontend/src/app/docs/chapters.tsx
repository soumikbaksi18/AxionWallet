import type { ReactNode } from "react";
import Link from "next/link";
import { CopyButton } from "@/components/ui/bits";
import sepolia from "../../../../contracts/deployments/sepolia.json";
import styles from "./docs.module.css";

export { sepolia };

export const REPOSITORY = "https://github.com/soumikbaksi18/AxionWallet";

/** Agent with the ENSIP-25, 26, 28 and 31 identity records and ERC-8004 entry #12066. */
export const IDENTITY_AGENT = "trader.test.axion.eth";
/** Agent with a final ScoreBond score, so the hook charges it 0.15%. */
export const SCORED_AGENT = "trader.trader-o4rkua.axion.eth";
export const verifyLink = (name: string) => `/verify?name=${name}`;

export const DEMO_AGENTS = [
  { name: IDENTITY_AGENT, note: "Identity records, ERC-8004 entry #12066" },
  { name: SCORED_AGENT, note: "Final score, fair tier, pays 0.15% per swap" },
] as const;

const API_ORIGIN = "https://axionwallet-demo-api.azurewebsites.net";
const EXPLORER = "https://sepolia.etherscan.io";
const IDENTITY_ACCOUNT = "0x6946Fd27658535Fad94c1715f6e1d69D60ceE280";
const ERC8004_ENTRY = 12066;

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

/** The score run on Sepolia (backend/scripts/score-flow.ts). Fee is the `fee` field of Uniswap's `Swap` event. */
const scoreRun: readonly { step: string; hashes: readonly string[]; fee?: string }[] = [
  { step: `Agent ${SCORED_AGENT} goes live with the hooked pool in its mandate`, hashes: ["0xe7e31623aa782fd5b712fecaa6f19d089fbc7342e9532e98fabfb22d73849b6b"] },
  { step: "Agent trade before any score", hashes: ["0xc974f9d725f39835663f9f535cdff3d07257105c7cc9c2883ecf378ae4a49dc9"], fee: "3000 (0.30%)" },
  { step: "An Auditor posts a deliberately wrong score (tier high) with a 25 USDC bond", hashes: ["0xcedbd9a6cc78aaf6d0e9d3c08f1c565b544e35eaf131e8514b8d40dc8a7d89f3"] },
  { step: "A challenger re-runs the scorer (tier low) and challenges with a matching bond", hashes: ["0xdc12c742320a7c2ddabe47916a40010d8c3d94973b080144eae7d02b1bb7d19a"] },
  { step: "Committee votes “wrong”, 1 and 2 of 3", hashes: ["0xbfb944f6ea73cff4dff4a641879c4d89fb55a41414eb95d8a25c7b5eabc2a8fd", "0x53623acbd476cf37a8ce9f20154c000b9392025faf5b6128119a71acf2963e0a"] },
  { step: "Third vote: the Auditor is slashed, 17.5 USDC to the challenger, 7.5 USDC donated to LPs via PoolManager.donate", hashes: ["0x99d6b170c78c7debf113534ed6a571730454c277f83473c156f3328c5be45d25"] },
  { step: "Agent trade after the slash", hashes: ["0xb58fc30abcea51f115f7e37f083ffed74ad9d3859a1465b61faf71a4ff19c3d3"], fee: "3000 (0.30%)" },
  { step: "Another Axion account posts the honest score (tier fair)", hashes: ["0xfbe6fb0f43cff937fdaf0d1d8c67d2f8cb3ab829cd3292b7ce9ff5727da3c288"] },
  { step: "No challenge within the hour: finalized, bond returned, written to axion.score in ENS", hashes: ["0x9f60d79742ab90993f9de071d4a13c090d10cb9426ed5b7947ed1906cef78263"] },
  { step: "Agent trade with a final score", hashes: ["0x3c15f0c42222042a6d00d90b936ef3d4505e6903ce0f4172e340f241f17e9e4b"], fee: "1500 (0.15%)" },
];

/** The pause run on Sepolia (backend/scripts/sepolia-flow.ts), in the legacy pool before the hook existed. */
const pauseRun = [
  ["Executed", "Agent swap through the legacy v4 pool", "0x79b147a5fb2fc1972183ff64f79a996b204aa59d52dfb49ad95d742c8070d735"],
  ["Paused", "Owner updates axion.status in ENS", "0x0dbed32eb2961b9a0f5b8b5917a6c0f34d9a425d090c0c386874f1fd7514a227"],
  ["Rejected", "Follow-up intent returns STATUS_PAUSED", "0x66a645be05d912f2b8390bf096abc6486ff92f05d4745f96e4e50c60a796f253"],
] as const;

const short = (hash: string) => `${hash.slice(0, 10)}…${hash.slice(-6)}`;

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
            Open the public verifier, which needs no sign-in. <Link href={verifyLink(IDENTITY_AGENT)}>{IDENTITY_AGENT}</Link>{" "}
            shows an agent’s ENS identity records and its ERC-8004 entry, both checked against Sepolia.{" "}
            <Link href={verifyLink(SCORED_AGENT)}>{SCORED_AGENT}</Link> shows an agent with a final audited score
            and the lower swap fee it pays.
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
          Going live also writes identity records, so others can find, check and pay the agent. Each follows the
          form its ENSIP defines (<Source path="shared/src/identity.ts">identity records</Source>).
        </p>
        <ReferenceTable caption="Identity records" columns={["Record", "Says", "Standard"]} rows={[
          ["Address", "Paying the agent’s name pays the account it trades from", "ENSIP-1"],
          [<code key="d">description</code>, "What the agent is", "ENSIP-26"],
          [<code key="c">agent-context</code>, "Context for other agents", "ENSIP-26"],
          [<code key="e">agent-endpoint[web]</code>, "Where its public page is", "ENSIP-26"],
          [<code key="r">agent-registration[&lt;registry&gt;][&lt;id&gt;]</code>, "Confirms its entry in the ERC-8004 Identity Registry", "ENSIP-25"],
          [<code key="a">accounts[&lt;chain&gt;]</code>, "The account it operates, with that account’s signed consent", "ENSIP-28"],
          [<code key="p">payment-preference</code>, "The asset and chain it prefers to be paid in (USDC)", "ENSIP-31"],
        ]} />
        <p>
          On Sepolia, <Link href={verifyLink(IDENTITY_AGENT)}>{IDENTITY_AGENT}</Link> carries these records. It is
          entry #{ERC8004_ENTRY} in the ERC-8004 Identity Registry, owned by its Axion account{" "}
          <a href={`${EXPLORER}/address/${IDENTITY_ACCOUNT}`}><code>{short(IDENTITY_ACCOUNT)}</code></a>. The verifier
          checks the registry link both ways: the name confirms the entry, and the entry names the agent back. The
          account consents through ERC-1271: the owner signs the ENSIP-28 message with SLH-DSA, and the verifier asks
          the account itself whether that signature is valid.
        </p>
        <p>
          A backend that serves the agent’s MCP server and A2A Agent Card also publishes them as{" "}
          <code>agent-endpoint[mcp]</code> and <code>agent-endpoint[a2a]</code> (ENSIP-26). The hosted demo API does not
          serve those routes yet. See <Source path="README.md#ens-integration-where-to-look">ENS integration call sites</Source>.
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
        </p>
        <p>
          The full path has run on Sepolia. <Link href={verifyLink(SCORED_AGENT)}>{SCORED_AGENT}</Link> paid 0.30%
          before it had a score. A deliberately wrong score was challenged and slashed, and an honest score was
          finalized and written to <code>axion.score</code> in ENS. The agent’s next swap paid 0.15%. Each fee is
          the <code>fee</code> field of Uniswap’s own <code>Swap</code> event. See the{" "}
          <a href="#score-run">score run receipts</a>.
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
        <div id="score-run">
          <ReferenceTable caption="Score run: wrong score slashed, honest score finalized, fee lowered" columns={["Step", "Transaction", "Swap fee"]} rows={scoreRun.map(({ step, hashes, fee }) => [
            step,
            <span key={hashes[0]}>
              {hashes.map((hash, i) => (
                <span key={hash}>{i > 0 && ", "}<a href={`${EXPLORER}/tx/${hash}`}><code>{short(hash)}</code></a></span>
              ))}
            </span>,
            fee ? <code key="fee">fee {fee}</code> : "",
          ])} />
        </div>
        <ReferenceTable caption="Pause run: an owner pauses the agent in ENS and its next trade is rejected" columns={["Outcome", "Evidence"]} rows={pauseRun.map(([outcome, label, hash]) => [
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
          The pause run used the legacy fixed-fee pool, before the hook was deployed. New agents trade in the
          dynamic-fee pool. The <Source path="SEPOLIA.md">Sepolia runbook</Source> covers ENS registration, deploy
          configuration, live execution, and the ScoreBond flow.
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
          You need Node.js and <a href="https://book.getfoundry.sh/">Foundry</a>. These are the same steps as the{" "}
          <Source path="README.md#run-it-locally">README</Source>.
        </p>
        <p>1. Build the shared package. Everything else imports it.</p>
        <CodeSample label="Shared package" command="cd shared && npm install && npm run build" />
        <p>2. Start a local chain in its own terminal, then deploy the contracts from another.</p>
        <CodeSample label="Local chain" command="anvil" />
        <CodeSample label="Contracts" command={`cd contracts && npm install
forge script script/DeployLocal.s.sol --rpc-url http://127.0.0.1:8545 \\
  --broadcast --private-key <anvil key #0>`} />
        <p>
          This writes the addresses to <code>contracts/deployments/31337.json</code>, which the backend reads.
        </p>
        <p>3. Start the backend.</p>
        <CodeSample label="Backend" command={`cd backend && npm install
cp .env.example .env
npm run start:dev`} />
        <p>
          For live trading on the local chain, set <code>RPC_URL=http://127.0.0.1:8545</code> and{" "}
          <code>RELAYER_PRIVATE_KEY=&lt;anvil key #0&gt;</code> in <code>backend/.env</code>. Without them, agents
          trade on paper only. The backend listens on port 4000.
        </p>
        <p>4. Start the frontend, then open <code>http://localhost:3000</code>, create a wallet, and switch the agent on.</p>
        <CodeSample label="Frontend" command={`cd frontend && npm install
npm run dev`} />
        <CodeSample label="Tests" command={`cd shared && npm test
cd contracts && forge test
cd backend && npm test`} />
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
  '${API_ORIGIN}/verify/${IDENTITY_AGENT}'`} />
        <p>
          For authenticated operations, the browser signs a host-bound challenge via <code>POST /auth/challenge</code>{" "}
          and <code>POST /auth/verify</code>. Use the <Source path="backend/src/chain/account.controller.ts">chain routes</Source>{" "}
          and <Source path="backend/src/auth/auth.controller.ts">auth routes</Source> for request definitions.
        </p>
      </>
    ),
  },
] satisfies { id: string; title: string; content: ReactNode }[];
