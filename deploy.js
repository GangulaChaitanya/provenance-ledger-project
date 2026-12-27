const fs = require("fs");
const { ethers, network } = require("hardhat");
async function main() {
  if (network.name === "mainnet") throw new Error("Mainnet deployment is prohibited");
  const [admin] = await ethers.getSigners();
  const delay = 3600; // admin transfer delay in seconds
  const c = await (await ethers.getContractFactory("ResearchDataProvenance")).deploy(delay, admin.address);
  await c.waitForDeployment();
  const out = { network: network.name, address: await c.getAddress(), deployTx: c.deploymentTransaction().hash, args: [delay, admin.address] };
  fs.mkdirSync("evidence", { recursive: true });
  fs.writeFileSync(`evidence/deployment-${network.name}.json`, JSON.stringify(out, null, 2));
  console.log(out);
  console.log(`Verify: npx hardhat verify --network ${network.name} ${out.address} ${delay} ${admin.address}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
