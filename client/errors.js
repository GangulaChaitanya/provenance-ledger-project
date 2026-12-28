// Plain-language messages for the contract's custom errors.
const MESSAGES = {
  UnknownDataset: "That dataset does not exist.",
  InvalidState: "This action is not allowed at the dataset's current stage.",
  NotAuthorised: "You are not allowed to act on this record.",
  ZeroHash: "A required fingerprint is missing.",
  ConsentExpired: "Consent has expired or the expiry date is in the past.",
  RecordFrozen: "An auditor has frozen this record.",
  HashMismatch: "The data changed after you reviewed it. Review it again.",
  EnforcedPause: "The ledger is paused by the administrator.",
  AccessControlUnauthorizedAccount: "Your wallet does not hold the required role.",
};
function explain(iface, data) {
  if (!data || data === "0x") return { name: "NoRevertData", message: "Transaction failed, possibly out of gas." };
  const parsed = iface.parseError(data);
  if (!parsed) return { name: "Unknown", message: "Transaction failed for an unrecognised reason." };
  return { name: parsed.name, message: MESSAGES[parsed.name] || "Transaction failed." };
}
module.exports = { explain, MESSAGES };
