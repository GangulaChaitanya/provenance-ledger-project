const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const { explain } = require("../client/errors");

const h = (s) => ethers.id(s);
const S = { None: 0, Submitted: 1, Active: 2, Rejected: 3, Revoked: 4, Archived: 5 };

async function deploy() {
  const [admin, res, res2, stew, con, aud, out] = await ethers.getSigners();
  const c = await (await ethers.getContractFactory("ResearchDataProvenance")).deploy();
  for (const [r, a] of [["RESEARCHER", res], ["RESEARCHER", res2], ["STEWARD", stew], ["CONSUMER", con], ["AUDITOR", aud]])
    await c.grantRole(await c[`${r}_ROLE`](), a.address);
  const expiry = (await time.latest()) + 86400;
  return { c, admin, res, res2, stew, con, aud, out, expiry };
}
async function submitted() {
  const x = await loadFixture(deploy);
  await x.c.connect(x.res).submitDataset(h("v1"), h("policy"), x.expiry);
  return x;
}
async function active() {
  const x = await submitted();
  await x.c.connect(x.stew).approveDataset(1, h("v1"));
  return x;
}
const state = async (c) => Number((await c.datasets(1)).status);

describe("Workflow", () => {
  it("submit, approve, access", async () => {
    const { c, con } = await active();
    expect(await state(c)).to.equal(S.Active);
    await expect(c.connect(con).requestAccess(1, h("study"))).to.emit(c, "AccessGranted").withArgs(1, con.address, 1, h("study"));
  });
  it("reject then resubmit by amendment", async () => {
    const { c, stew, res } = await submitted();
    await expect(c.connect(stew).rejectDataset(1, h("why"))).to.emit(c, "DatasetRejected");
    expect(await state(c)).to.equal(S.Rejected);
    await c.connect(res).amendDataset(1, h("v2"));
    expect(await state(c)).to.equal(S.Submitted);
  });
  it("owner and steward can each revoke, before or after approval", async () => {
    let x = await submitted();
    await expect(x.c.connect(x.res).revokeConsent(1)).to.emit(x.c, "ConsentRevoked");
    x = await active();
    await x.c.connect(x.stew).revokeConsent(1);
    expect(await state(x.c)).to.equal(S.Revoked);
  });
  it("archives rejected, revoked and expired records", async () => {
    let x = await submitted();
    await x.c.connect(x.stew).rejectDataset(1, h("why"));
    await x.c.connect(x.stew).archiveDataset(1);
    expect(await state(x.c)).to.equal(S.Archived);
    x = await active();
    await x.c.connect(x.res).revokeConsent(1);
    await expect(x.c.connect(x.stew).archiveDataset(1)).to.emit(x.c, "DatasetArchived");
    x = await active();
    await time.increaseTo(x.expiry);
    await x.c.connect(x.stew).archiveDataset(1);
    expect(await state(x.c)).to.equal(S.Archived);
  });
  it("pause blocks writes but never revocation, and unpause restores", async () => {
    const { c, con, res } = await active();
    await c.pause();
    await expect(c.connect(con).requestAccess(1, h("p"))).to.be.revertedWithCustomError(c, "EnforcedPause");
    await c.connect(res).revokeConsent(1);
    await c.unpause();
    expect(await state(c)).to.equal(S.Revoked);
  });
  it("auditor freeze blocks access and release restores it", async () => {
    const { c, con, aud } = await active();
    await c.connect(aud).setFrozen(1, true);
    await expect(c.connect(con).requestAccess(1, h("p"))).to.be.revertedWithCustomError(c, "RecordFrozen");
    await c.connect(aud).setFrozen(1, false);
    await expect(c.connect(con).requestAccess(1, h("p"))).to.emit(c, "AccessGranted");
  });
});

describe("Threat model", () => {
  it("T1 refuses access after revocation", async () => {
    const { c, con, res } = await active();
    await c.connect(res).revokeConsent(1);
    await expect(c.connect(con).requestAccess(1, h("p"))).to.be.revertedWithCustomError(c, "InvalidState");
  });
  it("T1 refuses access at and after expiry", async () => {
    const { c, con, expiry } = await active();
    await time.increaseTo(expiry);
    await expect(c.connect(con).requestAccess(1, h("p"))).to.be.revertedWithCustomError(c, "ConsentExpired");
  });
  it("T2 keeps earlier digests after amendment", async () => {
    const { c, res } = await active();
    await c.connect(res).amendDataset(1, h("v2"));
    expect(await c.versionHashes(1, 1)).to.equal(h("v1"));
    expect(await c.versionHashes(1, 2)).to.equal(h("v2"));
  });
  it("T2 refuses amendment by another researcher", async () => {
    const { c, res2 } = await active();
    await expect(c.connect(res2).amendDataset(1, h("x"))).to.be.revertedWithCustomError(c, "NotAuthorised");
  });
  it("T3 refuses every privileged call from an outsider", async () => {
    const { c, out, expiry } = await active();
    const o = c.connect(out), E = "AccessControlUnauthorizedAccount";
    for (const p of [o.submitDataset(h("a"), h("b"), expiry), o.approveDataset(1, h("v1")), o.rejectDataset(1, h("r")),
      o.amendDataset(1, h("a")), o.requestAccess(1, h("p")), o.setFrozen(1, true), o.archiveDataset(1), o.pause(), o.unpause(),
      o.grantRole(h("STEWARD_ROLE"), out.address)])
      await expect(p).to.be.revertedWithCustomError(c, E);
    await expect(o.revokeConsent(1)).to.be.revertedWithCustomError(c, "NotAuthorised");
  });
  it("T4 withdraws access until an amendment is re-approved", async () => {
    const { c, res, con } = await active();
    await c.connect(res).amendDataset(1, h("v2"));
    await expect(c.connect(con).requestAccess(1, h("p"))).to.be.revertedWithCustomError(c, "InvalidState");
  });
  it("T5 refuses approval if the digest changed after review", async () => {
    const { c, res, stew } = await submitted();
    await c.connect(res).amendDataset(1, h("swapped"));
    await expect(c.connect(stew).approveDataset(1, h("v1"))).to.be.revertedWithCustomError(c, "HashMismatch");
  });
  it("T6 refuses self-approval", async () => {
    const x = await submitted();
    await x.c.grantRole(await x.c.STEWARD_ROLE(), x.res.address);
    await expect(x.c.connect(x.res).approveDataset(1, h("v1"))).to.be.revertedWithCustomError(x.c, "NotAuthorised");
  });
  it("T7: a steward can revoke consent without the dataset owner", async () => {
    const { c, stew, res } = await active();
    expect(stew.address).not.to.equal(res.address);
    await expect(c.connect(stew).revokeConsent(1))
      .to.emit(c, "ConsentRevoked").withArgs(1, stew.address);
    expect(await state(c)).to.equal(S.Revoked);
  });
  it("T6 partial: a compromised admin can still grant itself roles", async () => {
    const { c, admin } = await submitted();
    await c.grantRole(await c.STEWARD_ROLE(), admin.address);
    await c.approveDataset(1, h("v1"));
    expect(await state(c)).to.equal(S.Active);
  });
});

describe("Guards and negative transitions", () => {
  it("rejects zero digests and past expiry", async () => {
    const { c, res, expiry } = await loadFixture(deploy);
    const r = c.connect(res);
    await expect(r.submitDataset(ethers.ZeroHash, h("p"), expiry)).to.be.revertedWithCustomError(c, "ZeroHash");
    await expect(r.submitDataset(h("a"), ethers.ZeroHash, expiry)).to.be.revertedWithCustomError(c, "ZeroHash");
    await expect(r.submitDataset(h("a"), h("p"), 1)).to.be.revertedWithCustomError(c, "ConsentExpired");
  });
  it("rejects unknown identifiers", async () => {
    const { c, stew } = await loadFixture(deploy);
    await expect(c.connect(stew).archiveDataset(9)).to.be.revertedWithCustomError(c, "UnknownDataset");
  });
  it("rejects zero digest amendment and zero purpose", async () => {
    const { c, res, con } = await active();
    await expect(c.connect(con).requestAccess(1, ethers.ZeroHash)).to.be.revertedWithCustomError(c, "ZeroHash");
    await expect(c.connect(res).amendDataset(1, ethers.ZeroHash)).to.be.revertedWithCustomError(c, "ZeroHash");
  });
  it("rejects out-of-order approve, reject, archive and revoke", async () => {
    const { c, stew } = await active();
    const s = c.connect(stew);
    await expect(s.approveDataset(1, h("v1"))).to.be.revertedWithCustomError(c, "InvalidState");
    await expect(s.rejectDataset(1, h("r"))).to.be.revertedWithCustomError(c, "InvalidState");
    await expect(s.archiveDataset(1)).to.be.revertedWithCustomError(c, "InvalidState");
    await s.revokeConsent(1);
    await expect(s.revokeConsent(1)).to.be.revertedWithCustomError(c, "InvalidState");
  });
  it("treats archived as terminal", async () => {
    const { c, res, stew, aud } = await active();
    await c.connect(res).revokeConsent(1);
    await c.connect(stew).archiveDataset(1);
    await expect(c.connect(res).amendDataset(1, h("z"))).to.be.revertedWithCustomError(c, "InvalidState");
    await expect(c.connect(stew).archiveDataset(1)).to.be.revertedWithCustomError(c, "InvalidState");
    await expect(c.connect(aud).setFrozen(1, true)).to.be.revertedWithCustomError(c, "InvalidState");
  });
  it("applies freeze to approval, amendment and archive", async () => {
    let x = await submitted();
    await x.c.connect(x.aud).setFrozen(1, true);
    await expect(x.c.connect(x.stew).approveDataset(1, h("v1"))).to.be.revertedWithCustomError(x.c, "RecordFrozen");
    await expect(x.c.connect(x.res).amendDataset(1, h("v2"))).to.be.revertedWithCustomError(x.c, "RecordFrozen");
    await x.c.connect(x.res).revokeConsent(1);
    await expect(x.c.connect(x.stew).archiveDataset(1)).to.be.revertedWithCustomError(x.c, "RecordFrozen");
  });
  it("rejects approval of lapsed consent", async () => {
    const { c, stew, expiry } = await submitted();
    await time.increaseTo(expiry);
    await expect(c.connect(stew).approveDataset(1, h("v1"))).to.be.revertedWithCustomError(c, "ConsentExpired");
  });
  it("insufficient gas leaves no state behind", async () => {
    const { c, res, expiry } = await loadFixture(deploy);
    await expect(c.connect(res).submitDataset(h("v1"), h("p"), expiry, { gasLimit: 60000 })).to.be.rejected;
    expect(await c.datasetCount()).to.equal(0n);
  });
  it("client turns revert data into plain language", async () => {
    const { c, con } = await submitted();
    let data;
    try { await c.connect(con).requestAccess.staticCall(1, h("p")); } catch (e) { data = e.data; }
    expect(explain(c.interface, data).name).to.equal("InvalidState");
    expect(explain(c.interface, "0x").name).to.equal("NoRevertData");
    expect(explain(c.interface, "0xdeadbeef").name).to.equal("Unknown");
  });
});
