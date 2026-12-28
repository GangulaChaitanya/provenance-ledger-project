const fs = require("fs");
const { ethers, network } = require("hardhat");

async function main() {
  if (network.name === "mainnet") throw new Error("Mainnet deployment is prohibited.");
  const [admin] = await ethers.getSigners();
  const contract = await (await ethers.getContractFactory("ResearchDataProvenance")).deploy();
  await contract.waitForDeployment();

  const result = {
    network: network.name,
    address: await contract.getAddress(),
    deployTx: contract.deploymentTransaction().hash,
    constructorArguments: [],
    deployer: admin.address,
  };
  fs.mkdirSync("evidence", { recursive: true });
  fs.writeFileSync(`evidence/deployment-${network.name}.json`, JSON.stringify(result, null, 2) + "\n");
  console.log(result);
  console.log(`Verify: npx hardhat verify --network ${network.name} ${result.address}`);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
