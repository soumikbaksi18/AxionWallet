# Azure App Service delivery

The [Axion CI and Azure release workflow](../.github/workflows/azure.yml) builds the NestJS backend for Linux x64. It deploys a checksummed ZIP to the existing Azure App Service. The frontend stays on Vercel.

## Build and release flow

- Pull requests run the workflow linter, changed-commit secret scan, shared and backend build/lint/test gates, frontend lint and build, and Foundry tests plus the backend E2E suite against a disposable Anvil chain. These jobs use no Azure credentials or production provider keys.
- The backend job starts the exact deployment ZIP on Linux using scratch SQLite and generated test credentials. It checks `/health` for the commit SHA embedded in the package and checks the packaged Sepolia manifest through `/chain`.
- Each successful package step retains the ZIP and SHA-256 checksum for 30 days. The artifact name includes the commit and workflow attempt. A production run uses that artifact without rebuilding after approval. Start a fresh dispatch or re-run all jobs if another package is needed.
- Only `main` can be selected for deployment. The production job uses a named GitHub Environment and GitHub OIDC, serializes deployments, and checks that a forward release still matches the tip of `main`.
- The Azure job validates the checksum, makes a ZIP deployment, and checks the actual running commit, Sepolia configuration, allowed Vercel origin, and optionally a real demo agent. The run summary identifies the source artifact and backend URL.

## Configure the GitHub production environment

A GitHub repository admin can perform these steps under **Settings → Environments → production**.

1. Create the `production` environment. Choose **Selected branches and tags** and add `main` as the only allowed **branch**, with no tag rule. Add an independent required reviewer if the team uses release approvals. Under **Settings → Rules**, protect `main` and require the four named CI checks before merging.
2. Set the following environment variables in `production`. These values identify resources. Runtime secrets and provider keys belong in Azure App Service settings.

| Variable | Value |
| --- | --- |
| `AZURE_CLIENT_ID` | Client ID of the dedicated GitHub deployment identity |
| `AZURE_TENANT_ID` | Azure tenant ID |
| `AZURE_SUBSCRIPTION_ID` | Azure subscription ID |
| `AZURE_RESOURCE_GROUP` | `rg-axionwallet-demo` |
| `AZURE_APP_NAME` | `axionwallet-demo-api` |
| `AXION_FRONTEND_ORIGIN` | `https://axion-wallet.vercel.app` |
| `AZURE_VERIFY_AGENT` | `trader.demo-mlntsp.axion.eth` for the public verifier smoke check, or unset to skip that check |

3. Configure Azure OIDC after confirming the environment allows only `main`.
4. Set the **repository-level** Actions variable `AZURE_DEPLOY_ENABLED=true` after verifying the branch policy, identity and environment variables. It gates production releases from `main` and the manual workflow, leaving CI available before setup. Dispatch the workflow on `main` with an empty rollback input for the first release.

The status check names are **Workflow and secret checks**, **Backend and shared**, **Foundry and Anvil integration**, and **Frontend lint and build**.

## Configure Azure OIDC

Use a dedicated user-assigned managed identity with Website Contributor at the **single App Service resource** scope. The app's own runtime identity is separate. No publish profile or client secret is required.

Run the following with the Azure CLI. The role assignment is idempotent if it already matches.

```bash
group=rg-axionwallet-demo
app=axionwallet-demo-api
identity=id-axionwallet-github-production

az identity create --resource-group "$group" --name "$identity" --output none
principal="$(az identity show -g "$group" -n "$identity" --query principalId -o tsv)"
scope="$(az webapp show -g "$group" -n "$app" --query id -o tsv)"
az role assignment create --role 'Website Contributor' \
  --assignee-object-id "$principal" --assignee-principal-type ServicePrincipal \
  --scope "$scope" --output none

az identity federated-credential create -g "$group" --identity-name "$identity" \
  --name axionwallet-github-production \
  --issuer https://token.actions.githubusercontent.com \
  --subject 'repo:soumikbaksi18@98236654/AxionWallet@1485271374:environment:production' \
  --audiences api://AzureADTokenExchange --output none

az identity show -g "$group" -n "$identity" --query '{clientId:clientId,tenantId:tenantId}' -o json
az account show --query id -o tsv
```

AxionWallet uses GitHub's immutable OIDC subject format. The numbers are GitHub's owner and repository IDs. For a different repository, take the IDs and names from that repository's GitHub API response and confirm the subject format for its OIDC settings.

Set Linux Node 24 LTS with startup command `cd /home/site/wwwroot/backend && node dist/main.js`. Set `WEBSITE_RUN_FROM_PACKAGE=1` and `SCM_DO_BUILD_DURING_DEPLOYMENT=false`. The workflow only updates application code. Keep the existing runtime settings in App Service, including `PORT=3000`, `NODE_ENV=production`, `AUTH_DOMAIN=axion-wallet.vercel.app`, `CORS_ORIGINS=https://axion-wallet.vercel.app`, and `CHAIN_ID=11155111`.

Use `DATABASE_FILE=/home/axion-data/axion.db`, `DATABASE_JOURNAL_MODE=delete`, and a single App Service instance for this SQLite deployment. The startup process runs migrations against the persistent database. Keep JWT and key-encryption secrets stable across code releases. The public verifier and indexer only require a Sepolia RPC with suitable log-query limits. Live trading also requires an explicitly configured funded relayer. Keep these credentials and any LLM provider keys in App Service settings.

## Roll back a release

1. Identify an earlier successful **forward** deployment run from `main` with a retained release artifact. Confirm its backend is compatible with the database schema currently deployed. Use additive migrations when possible and take a consistent database backup before changes that would make an older package incompatible.
2. Run **Axion CI and Azure release** on `main` with that run's numeric ID in `rollback_run_id`. The production environment and single-deployment concurrency gate apply to rollbacks. The workflow validates the source run, checks that it deployed successfully, downloads the original package, verifies the SHA-256 checksum, and runs the production smoke checks.
3. Review the live `/health` release field and verify `/chain` and the optional demo agent again. If a database restore is required, handle it separately to account for data written since the backup.

The current Free App Service plan has one production instance and no deployment slots. A ZIP rollout restarts that instance, and a failed post-deploy check fails the run. A rollback is a separate, explicit operation.

## Troubleshoot and operate

- **CI red**. Open the first failing job. Re-run the corresponding package test locally using `npm ci`. Foundry E2E uses Anvil with temporary test-only accounts and never broadcasts to Sepolia.
- **OIDC error**. Confirm the deployment job used `production` on `main`, the Azure identity's issuer and subject match, and Website Contributor is assigned to the correct app. Allow a few minutes for Azure to propagate newly created assignments.
- **Package deployment succeeds while smoke checks fail**. Check App Service startup logs and `/health`. A mismatched `release` means the expected ZIP is not serving traffic. If the health check succeeds but the agent lookup fails, examine RPC connectivity and the deployed Sepolia manifest. App Service logs and the Actions summary help distinguish these cases.
- **Vercel frontend still uses localhost**. Set `NEXT_PUBLIC_API_URL=https://axionwallet-demo-api.azurewebsites.net` in the existing Vercel project's production environment and rebuild it. This requires access to that Vercel project separately.

[Azure OIDC for GitHub Actions](https://learn.microsoft.com/azure/developer/github/connect-from-azure-openid-connect) · [GitHub OIDC subject format](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims) · [App Service ZIP packages](https://learn.microsoft.com/azure/app-service/deploy-run-package) · [GitHub deployment environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
