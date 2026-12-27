require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();
const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");

// USE_LOCAL_SOLC=1 uses the solc npm package instead of downloading the compiler.
if (process.env.USE_LOCAL_SOLC) {
  subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async (args) => ({
    compilerPath: require.resolve("solc/soljson.js"),
    isSolcJs: true, version: args.solcVersion, longVersion: "0.8.28+commit.7893614a",
  }));
}
const keys = ["ADMIN_KEY","RESEARCHER_KEY","STEWARD_KEY","CONSUMER_KEY","AUDITOR_KEY"]
  .map((k) => process.env[k]).filter(Boolean);

module.exports = {
  solidity: { version: "0.8.28", settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" } },
  networks: { sepolia: { url: process.env.SEPOLIA_RPC_URL || "", accounts: keys } },
  etherscan: { apiKey: process.env.ETHERSCAN_API_KEY || "" },
};
