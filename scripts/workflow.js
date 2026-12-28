// Runs the successful executions and induced failures, and writes the transaction hashes.
const fs = require("fs");
const { ethers, network } = require("hardhat");
const { explain } = require("../client/errors");

async function main() {
  const signers = await ethers.getSigners();
  if (network.name === "sepolia") {
    if (signers.length < 5) throw new Error("Configure all five test-only wallets in .env before running on Sepolia.");
    const addresses = signers.slice(0, 5).map((signer) => signer.address.toLowerCase());
    if (new Set(addresses).size !== 5) throw new Error("ADMIN, RESEARCHER, STEWARD, CONSUMER and AUDITOR must be five distinct wallets.");
    for (const signer of signers.slice(0, 5)) {
      const balance = await ethers.provider.getBalance(signer.address);
      if (balance === 0n) throw new Error(`Wallet ${signer.address} has no Sepolia ETH for gas.`);
    }
  }
  const [admin, res, stew, con, aud] = signers;
  let address;
  if (network.name === "hardhat") {
    const c = await (await ethers.getContractFactory("ResearchDataProvenance")).deploy();
    address = await c.getAddress();
  } else {
    address = JSON.parse(fs.readFileSync(`evidence/deployment-${network.name}.json`)).address;
  }
  const c = await ethers.getContractAt("ResearchDataProvenance", address);
  if (!(await c.hasRole(await c.DEFAULT_ADMIN_ROLE(), admin.address))) {
    throw new Error(`ADMIN_KEY address ${admin.address} does not hold DEFAULT_ADMIN_ROLE on ${address}.`);
  }
  const rows = ["| # | Operation | Actor | Result | Transaction hash |", "|---|---|---|---|---|"];
  const h = ethers.id;
  let n = 0, f = 0;
  async function ok(label, actor, signer, method, ...args) {
    const tx = await c.connect(signer)[method](...args);
    await tx.wait();
    rows.push(`| ${++n} | ${label} | ${actor} | Success | ${tx.hash} |`);
    console.log(rows.at(-1));
  }
  async function fail(label, actor, signer, method, ...args) {
    let reason = "did not revert";
    try { await c.connect(signer)[method].staticCall(...args); } catch (e) { reason = explain(c.interface, e.data).name; }
    if (reason === "did not revert") throw new Error(`${label} should have reverted`);
    let hash;
    try {
      const tx = await c.connect(signer)[method](...args, { gasLimit: 200000 }); // fixed limit so it is mined
      hash = tx.hash;
      await tx.wait();
    } catch (e) { hash = hash || e.transactionHash || e.receipt?.hash; }
    rows.push(`| F${++f} | ${label} | ${actor} | Reverted: ${reason} | ${hash} |`);
    console.log(rows.at(-1));
  }

  for (const [role, who] of [["RESEARCHER", res], ["STEWARD", stew], ["CONSUMER", con], ["AUDITOR", aud]])
    await ok(`grantRole ${role}`, "Admin", admin, "grantRole", await c[`${role}_ROLE`](), who.address);
  const expiry = Math.floor(Date.now() / 1000) + 30 * 86400;
  const id = (await c.datasetCount()) + 1n;
  await ok("submitDataset", "Researcher", res, "submitDataset", h("demo-v1"), h("demo-policy"), expiry);
  await ok("approveDataset", "Steward", stew, "approveDataset", id, h("demo-v1"));
  await ok("requestAccess v1", "Consumer", con, "requestAccess", id, h("demo-purpose"));
  await ok("setFrozen true", "Auditor", aud, "setFrozen", id, true);
  await ok("setFrozen false", "Auditor", aud, "setFrozen", id, false);
  await ok("amendDataset", "Researcher", res, "amendDataset", id, h("demo-v2"));
  await ok("approveDataset v2", "Steward", stew, "approveDataset", id, h("demo-v2"));
  await ok("requestAccess v2", "Consumer", con, "requestAccess", id, h("demo-purpose"));
  await ok("revokeConsent", "Steward (T7)", stew, "revokeConsent", id);
  await fail("requestAccess after revocation", "Consumer", con, "requestAccess", id, h("demo-purpose"));
  await fail("approveDataset by non-steward", "Researcher", res, "approveDataset", id, h("demo-v2"));
  await ok("archiveDataset", "Steward", stew, "archiveDataset", id);
  await fail("amendDataset on archived record", "Researcher", res, "amendDataset", id, h("demo-v3"));
  fs.mkdirSync("evidence", { recursive: true });
  fs.writeFileSync(`evidence/executions-${network.name}.md`, rows.join("\n") + "\n");
}
main().catch((e) => { console.error(e); process.exit(1); });
