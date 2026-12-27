const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
async function run(name) {
  const [admin, res, stew, con, aud] = await ethers.getSigners();
  const c = await (await ethers.getContractFactory(name)).deploy(0, admin.address);
  const out = { deploy: (await c.deploymentTransaction().wait()).gasUsed };
  const gas = async (k, p) => { out[k] = (await (await p).wait()).gasUsed; };
  await gas("grantRole", c.grantRole(await c.RESEARCHER_ROLE(), res.address));
  for (const [r, a] of [["STEWARD", stew], ["CONSUMER", con], ["AUDITOR", aud]]) await c.grantRole(await c[`${r}_ROLE`](), a.address);
  const h = ethers.id, exp = (await time.latest()) + 86400;
  await (await c.connect(res).submitDataset(h("a"), h("p"), exp)).wait();   // warm-up: counter becomes non-zero
  await gas("submitDataset", c.connect(res).submitDataset(h("b"), h("p"), exp));
  await gas("approveDataset", c.connect(stew).approveDataset(2, h("b")));
  await gas("requestAccess", c.connect(con).requestAccess(2, h("q")));
  await gas("setFrozen", c.connect(aud).setFrozen(2, true));
  await c.connect(aud).setFrozen(2, false);
  await gas("amendDataset", c.connect(res).amendDataset(2, h("c")));
  await gas("rejectDataset", c.connect(stew).rejectDataset(2, h("r")));
  await gas("revokeConsent", c.connect(res).revokeConsent(1));
  await gas("archiveDataset", c.connect(stew).archiveDataset(1));
  await gas("pause", c.pause());
  await gas("unpause", c.unpause());
  return out;
}
(async () => {
  const before = await run("ProvenanceUnpacked"), after = await run("ResearchDataProvenance");
  for (const k of Object.keys(after))
    console.log(k, before[k].toString(), after[k].toString(), (after[k] - before[k]).toString(), (Number(after[k] - before[k]) * 100 / Number(before[k])).toFixed(1) + "%");
})();
