// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControlDefaultAdminRules} from "@openzeppelin/contracts/access/extensions/AccessControlDefaultAdminRules.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/// @title ResearchDataProvenance
/// @notice Provenance ledger for research datasets with consent checked at access time.
/// @dev Holds digests only. No personal data may be passed to any function.
contract ProvenanceUnpacked is AccessControlDefaultAdminRules, Pausable {
    /// @notice Lifecycle states. Expiry is derived from consentExpiry, not stored.
    enum Status { None, Submitted, Active, Rejected, Revoked, Archived }

    /// @dev Gas baseline only: unpacked field order. Not for deployment.
    struct Dataset {
        address owner;
        bytes32 contentHash;
        bytes32 policyHash;
        uint64 consentExpiry;
        uint16 version;
        Status status;
        bool frozen;
    }

    /// @notice Ethics/data steward role.
    bytes32 public constant STEWARD_ROLE = keccak256("STEWARD_ROLE");
    /// @notice Data submitter role.
    bytes32 public constant RESEARCHER_ROLE = keccak256("RESEARCHER_ROLE");
    /// @notice Data consumer role.
    bytes32 public constant CONSUMER_ROLE = keccak256("CONSUMER_ROLE");
    /// @notice Auditor role: may freeze disputed records.
    bytes32 public constant AUDITOR_ROLE = keccak256("AUDITOR_ROLE");

    /// @notice Identifier of the most recent dataset.
    uint256 public datasetCount;
    /// @notice Dataset records by identifier.
    mapping(uint256 id => Dataset record) public datasets;
    /// @notice Append-only digest history.
    mapping(uint256 id => mapping(uint16 version => bytes32 digest)) public versionHashes;

    /// @notice A dataset was registered.
    event DatasetSubmitted(uint256 indexed id, address indexed owner, bytes32 contentHash, bytes32 policyHash, uint64 consentExpiry);
    /// @notice A steward approved a specific digest.
    event DatasetApproved(uint256 indexed id, address indexed steward, bytes32 contentHash);
    /// @notice A steward rejected a submission.
    event DatasetRejected(uint256 indexed id, address indexed steward, bytes32 reasonHash);
    /// @notice A new version was appended and now awaits approval.
    event DatasetAmended(uint256 indexed id, uint16 version, bytes32 contentHash);
    /// @notice Consent was withdrawn.
    event ConsentRevoked(uint256 indexed id, address indexed actor);
    /// @notice A consumer passed the consent check.
    event AccessGranted(uint256 indexed id, address indexed consumer, uint16 version, bytes32 purposeHash);
    /// @notice An auditor froze or released a record.
    event FreezeChanged(uint256 indexed id, address indexed auditor, bool frozen);
    /// @notice A record reached its terminal state.
    event DatasetArchived(uint256 indexed id, address indexed steward);

    /// @notice The identifier does not exist.
    error UnknownDataset(uint256 id);
    /// @notice The operation is not allowed in the current state.
    error InvalidState(Status current);
    /// @notice The caller is not allowed to act on this record.
    error NotAuthorised(address caller);
    /// @notice A zero digest was supplied.
    error ZeroHash();
    /// @notice The expiry is not in the future, or consent has lapsed.
    error ConsentExpired(uint64 expiry);
    /// @notice The record is frozen.
    error RecordFrozen(uint256 id);
    /// @notice The digest under review is not the current one.
    error HashMismatch(bytes32 current);

    /// @notice Deploys the ledger.
    /// @param adminDelay Seconds that must pass before an admin transfer can be accepted.
    /// @param initialAdmin Holder of the default admin role.
    constructor(uint48 adminDelay, address initialAdmin) AccessControlDefaultAdminRules(adminDelay, initialAdmin) {}

    /// @notice Stops all workflow writes except consent revocation.
    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) { _pause(); }

    /// @notice Resumes workflow writes.
    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) { _unpause(); }

    /// @notice Registers a dataset.
    /// @param contentHash Salted digest of the off-chain dataset.
    /// @param policyHash Digest of the consent policy document.
    /// @param consentExpiry Unix time after which access is refused.
    /// @return id New dataset identifier.
    function submitDataset(bytes32 contentHash, bytes32 policyHash, uint64 consentExpiry)
        external whenNotPaused onlyRole(RESEARCHER_ROLE) returns (uint256 id)
    {
        if (contentHash == bytes32(0) || policyHash == bytes32(0)) revert ZeroHash();
        if (consentExpiry <= block.timestamp) revert ConsentExpired(consentExpiry);
        id = ++datasetCount;
        datasets[id] = Dataset(msg.sender, contentHash, policyHash, consentExpiry, 1, Status.Submitted, false);
        versionHashes[id][1] = contentHash;
        emit DatasetSubmitted(id, msg.sender, contentHash, policyHash, consentExpiry);
    }

    /// @notice Approves the exact digest the steward reviewed. Self-approval is refused.
    /// @param id Dataset identifier.
    /// @param reviewedHash Digest that was reviewed.
    function approveDataset(uint256 id, bytes32 reviewedHash) external whenNotPaused onlyRole(STEWARD_ROLE) {
        Dataset storage d = _get(id);
        if (d.status != Status.Submitted) revert InvalidState(d.status);
        if (d.frozen) revert RecordFrozen(id);
        if (d.owner == msg.sender) revert NotAuthorised(msg.sender);
        if (d.contentHash != reviewedHash) revert HashMismatch(d.contentHash);
        if (d.consentExpiry <= block.timestamp) revert ConsentExpired(d.consentExpiry);
        d.status = Status.Active;
        emit DatasetApproved(id, msg.sender, reviewedHash);
    }

    /// @notice Rejects a submission.
    /// @param id Dataset identifier.
    /// @param reasonHash Digest of the off-chain reason.
    function rejectDataset(uint256 id, bytes32 reasonHash) external whenNotPaused onlyRole(STEWARD_ROLE) {
        Dataset storage d = _get(id);
        if (d.status != Status.Submitted) revert InvalidState(d.status);
        d.status = Status.Rejected;
        emit DatasetRejected(id, msg.sender, reasonHash);
    }

    /// @notice Appends a version. Access stops until a steward approves it.
    /// @param id Dataset identifier.
    /// @param newHash Salted digest of the new version.
    function amendDataset(uint256 id, bytes32 newHash) external whenNotPaused onlyRole(RESEARCHER_ROLE) {
        Dataset storage d = _get(id);
        if (d.owner != msg.sender) revert NotAuthorised(msg.sender);
        if (d.status == Status.Revoked || d.status == Status.Archived) revert InvalidState(d.status);
        if (d.frozen) revert RecordFrozen(id);
        if (newHash == bytes32(0)) revert ZeroHash();
        uint16 v = ++d.version;
        d.contentHash = newHash;
        d.status = Status.Submitted;
        versionHashes[id][v] = newHash;
        emit DatasetAmended(id, v, newHash);
    }

    /// @notice Withdraws consent. Works while paused or frozen.
    /// @param id Dataset identifier.
    function revokeConsent(uint256 id) external {
        Dataset storage d = _get(id);
        if (msg.sender != d.owner && !hasRole(STEWARD_ROLE, msg.sender)) revert NotAuthorised(msg.sender);
        if (d.status != Status.Submitted && d.status != Status.Active) revert InvalidState(d.status);
        d.status = Status.Revoked;
        emit ConsentRevoked(id, msg.sender);
    }

    /// @notice Records an access grant if consent is valid now.
    /// @param id Dataset identifier.
    /// @param purposeHash Salted digest of the stated purpose.
    function requestAccess(uint256 id, bytes32 purposeHash) external whenNotPaused onlyRole(CONSUMER_ROLE) {
        Dataset storage d = _get(id);
        if (d.status != Status.Active) revert InvalidState(d.status);
        if (d.frozen) revert RecordFrozen(id);
        if (d.consentExpiry <= block.timestamp) revert ConsentExpired(d.consentExpiry);
        if (purposeHash == bytes32(0)) revert ZeroHash();
        emit AccessGranted(id, msg.sender, d.version, purposeHash);
    }

    /// @notice Freezes or releases a disputed record.
    /// @param id Dataset identifier.
    /// @param frozen New freeze flag.
    function setFrozen(uint256 id, bool frozen) external onlyRole(AUDITOR_ROLE) {
        Dataset storage d = _get(id);
        if (d.status == Status.Archived) revert InvalidState(d.status);
        d.frozen = frozen;
        emit FreezeChanged(id, msg.sender, frozen);
    }

    /// @notice Archives a rejected, revoked or expired record.
    /// @param id Dataset identifier.
    function archiveDataset(uint256 id) external whenNotPaused onlyRole(STEWARD_ROLE) {
        Dataset storage d = _get(id);
        bool closed = d.status == Status.Rejected || d.status == Status.Revoked;
        bool lapsed = d.status != Status.Archived && d.consentExpiry <= block.timestamp;
        if (!closed && !lapsed) revert InvalidState(d.status);
        if (d.frozen) revert RecordFrozen(id);
        d.status = Status.Archived;
        emit DatasetArchived(id, msg.sender);
    }

    function _get(uint256 id) private view returns (Dataset storage d) {
        d = datasets[id];
        if (d.status == Status.None) revert UnknownDataset(id);
    }
}
