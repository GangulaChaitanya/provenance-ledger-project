# Research Data Provenance Ledger

Requires Node 20+. Never commit `.env`. Use new test-only wallets.

    npm ci --legacy-peer-deps
    npx hardhat test
    npx hardhat coverage
    npx hardhat run scripts/gas.js
    npx hardhat run scripts/workflow.js          # local rehearsal

Sepolia: copy `.env.example` to `.env`, fill it, and fund all five wallets with test ETH.

    npx hardhat run scripts/deploy.js --network sepolia
    npx hardhat verify --network sepolia <address> 3600 <adminAddress>
    npx hardhat run scripts/workflow.js --network sepolia

Results are written to `evidence/`.

Static analysis (Slither 0.11.3):

    slither contracts/ResearchDataProvenance.sol --filter-paths node_modules \
      --solc-remaps "@openzeppelin=$PWD/node_modules/@openzeppelin"

`contracts/ProvenanceUnpacked.sol` is a gas baseline only.
External code: OpenZeppelin Contracts 5.3.0 (MIT), Hardhat 2.28.0.
