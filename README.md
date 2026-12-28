# Research Data Provenance Ledger

Requires Node 20+. Use test-only Sepolia wallets. Never commit `.env`.

## Setup
```bash
npm ci --legacy-peer-deps
cp .env.example .env
```
Fill `.env` locally. It is excluded by Git. Set `ADMIN_KEY` to the existing deployer's key for the recorded deployment, and use four other distinct test-only wallets for the operational roles. Keep all private keys only in your local `.env`.

## Local checks
```bash
npx hardhat compile
npx hardhat test
npx hardhat coverage
npx hardhat run scripts/gas.js
npx hardhat run scripts/workflow.js
```

## Existing Sepolia deployment
`evidence/deployment-sepolia.json` records the reported deployed address only.
It does not certify that the workflow transactions have been executed on Sepolia.

After confirming the five distinct test-only wallets are configured and funded with Sepolia ETH,
and after confirming source/ABI compatibility with the deployed contract, run:
```bash
npx hardhat run scripts/workflow.js --network sepolia
```

To verify the existing no-argument deployment (only if compiler settings and source
match the deployed bytecode):
```bash
npx hardhat verify --network sepolia 0x391fC2CB2e88536850867369E8Dc4D4a46d382E4
```

## Structure
- `contracts/ResearchDataProvenance.sol`: no-argument-constructor source reconstruction.
- `contracts/ProvenanceUnpacked.sol`: gas baseline only.
- `test/provenance.test.js`: Hardhat suite, including the T7 steward-revocation test.
- `scripts/`: deployment, gas and workflow scripts.
- `client/errors.js`: client-side revert explanations.
- `evidence/`: deployment record and generated execution evidence.

External library: OpenZeppelin Contracts 5.3.0 (MIT).
