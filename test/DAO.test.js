const { expect } = require("chai");
const { ethers } = require("hardhat");
const { mine, time } = require("@nomicfoundation/hardhat-network-helpers");

describe("On-Chain DAO", function () {
  let owner, alice, bob, carol;
  let token, timelock, governor, treasury;

  // Governance params (small values for testing)
  const VOTING_DELAY = 1;      // 1 block
  const VOTING_PERIOD = 10;    // 10 blocks
  const PROPOSAL_THRESHOLD = ethers.parseEther("1000");
  const QUORUM_FRACTION = 4;   // 4%
  const TIMELOCK_MIN_DELAY = 1; // 1 second

  beforeEach(async () => {
    [owner, alice, bob, carol] = await ethers.getSigners();

    // 1. Token
    const GovernanceToken = await ethers.getContractFactory("GovernanceToken");
    token = await GovernanceToken.deploy("Test DAO Token", "TDAO");

    // Distribute tokens
    await token.transfer(alice.address, ethers.parseEther("10000000")); // 10% → alice
    await token.transfer(bob.address,   ethers.parseEther("5000000"));  // 5% → bob
    await token.transfer(carol.address, ethers.parseEther("1000000"));  // 1% → carol

    // Delegate votes (required before voting)
    await token.connect(alice).delegate(alice.address);
    await token.connect(bob).delegate(bob.address);
    await token.connect(carol).delegate(carol.address);
    await token.delegate(owner.address);

    // 2. Timelock
    const TimelockController = await ethers.getContractFactory("TimelockController");
    timelock = await TimelockController.deploy(
      TIMELOCK_MIN_DELAY,
      [],
      [],
      owner.address
    );

    // 3. Governor
    const DAOGovernor = await ethers.getContractFactory("DAOGovernor");
    governor = await DAOGovernor.deploy(
      await token.getAddress(),
      await timelock.getAddress(),
      VOTING_DELAY,
      VOTING_PERIOD,
      PROPOSAL_THRESHOLD,
      QUORUM_FRACTION
    );

    // 4. Treasury
    const Treasury = await ethers.getContractFactory("Treasury");
    treasury = await Treasury.deploy(
      await timelock.getAddress(),
      await timelock.getAddress()
    );

    // 5. Configure timelock
    const PROPOSER_ROLE = await timelock.PROPOSER_ROLE();
    const EXECUTOR_ROLE = await timelock.EXECUTOR_ROLE();
    const CANCELLER_ROLE = await timelock.CANCELLER_ROLE();
    await timelock.grantRole(PROPOSER_ROLE, await governor.getAddress());
    await timelock.grantRole(EXECUTOR_ROLE, await governor.getAddress());
    await timelock.grantRole(CANCELLER_ROLE, await governor.getAddress());

    // Fund treasury
    await owner.sendTransaction({ to: await treasury.getAddress(), value: ethers.parseEther("10") });
    // Fund timelock too (for ETH transfer test)
    await owner.sendTransaction({ to: await timelock.getAddress(), value: ethers.parseEther("10") });
  });

  describe("GovernanceToken", () => {
    it("total supply is 100M", async () => {
      const total = await token.totalSupply();
      expect(total).to.equal(ethers.parseEther("100000000"));
    });

    it("voting power equals delegated balance", async () => {
      const aliceVotes = await token.getVotes(alice.address);
      expect(aliceVotes).to.equal(ethers.parseEther("10000000"));
    });

    it("undelegated tokens have 0 voting power", async () => {
      const GovernanceToken = await ethers.getContractFactory("GovernanceToken");
      const newToken = await GovernanceToken.deploy("Test", "T");
      // owner has all tokens but has NOT called delegate yet
      // Wait - owner did delegate above in beforeEach. Let's check a fresh account
      const [,,,,fresh] = await ethers.getSigners();
      await token.transfer(fresh.address, ethers.parseEther("1000"));
      // fresh hasn't delegated
      const freshVotes = await token.getVotes(fresh.address);
      expect(freshVotes).to.equal(0n);
    });
  });

  describe("Full Proposal Lifecycle", () => {
    let proposalId;
    let targets, values, calldatas, description;

    beforeEach(async () => {
      // Proposal: transfer 1 ETH from treasury to bob
      const transferCalldata = treasury.interface.encodeFunctionData("transferEth", [
        bob.address,
        ethers.parseEther("1")
      ]);

      targets = [await treasury.getAddress()];
      values = [0n];
      calldatas = [transferCalldata];
      description = "Proposal #1: Pay 1 ETH to Bob for services rendered";

      // Alice creates proposal (has enough tokens)
      const tx = await governor.connect(alice).propose(
        targets, values, calldatas, description
      );
      const receipt = await tx.wait();
      const event = receipt.logs.find(l => l.fragment?.name === "ProposalCreated");
      proposalId = event.args.proposalId;
    });

    it("proposal is in Pending state after creation", async () => {
      const state = await governor.state(proposalId);
      expect(state).to.equal(0); // Pending
    });

    it("proposal becomes Active after voting delay", async () => {
      await mine(VOTING_DELAY + 1);
      const state = await governor.state(proposalId);
      expect(state).to.equal(1); // Active
    });

    it("vote passes with enough For votes", async () => {
      await mine(VOTING_DELAY + 1);

      // Alice and Bob vote For
      await governor.connect(alice).castVote(proposalId, 1); // For
      await governor.connect(bob).castVote(proposalId, 1);   // For

      // End voting period
      await mine(VOTING_PERIOD + 1);

      const state = await governor.state(proposalId);
      expect(state).to.equal(4); // Succeeded
    });

    it("vote fails with enough Against votes", async () => {
      await mine(VOTING_DELAY + 1);

      // Alice votes Against
      await governor.connect(alice).castVote(proposalId, 0); // Against

      await mine(VOTING_PERIOD + 1);
      const state = await governor.state(proposalId);
      expect(state).to.equal(3); // Defeated
    });

    it("full lifecycle: propose → vote → queue → execute", async () => {
      const bobBalBefore = await ethers.provider.getBalance(bob.address);
      const treasuryBalBefore = await treasury.ethBalance();

      // Vote
      await mine(VOTING_DELAY + 1);
      await governor.connect(alice).castVote(proposalId, 1);
      await governor.connect(bob).castVote(proposalId, 1);
      await mine(VOTING_PERIOD + 1);

      expect(await governor.state(proposalId)).to.equal(4); // Succeeded

      // Queue in timelock
      const descHash = ethers.id(description);
      await governor.queue(targets, values, calldatas, descHash);
      expect(await governor.state(proposalId)).to.equal(5); // Queued

      // Wait for timelock delay
      await time.increase(TIMELOCK_MIN_DELAY + 1);

      // Execute
      await governor.execute(targets, values, calldatas, descHash);
      expect(await governor.state(proposalId)).to.equal(7); // Executed

      // Verify ETH was transferred
      const bobBalAfter = await ethers.provider.getBalance(bob.address);
      expect(bobBalAfter).to.be.gt(bobBalBefore);
      console.log(`    Bob received: ${ethers.formatEther(bobBalAfter - bobBalBefore)} ETH`);
    });

    it("cannot vote twice", async () => {
      await mine(VOTING_DELAY + 1);
      await governor.connect(alice).castVote(proposalId, 1);
      await expect(
        governor.connect(alice).castVote(proposalId, 0)
      ).to.be.revertedWithCustomError(governor, "GovernorAlreadyCastVote");
    });

    it("cannot create proposal without enough tokens", async () => {
      const [,,,,poorGuy] = await ethers.getSigners();
      await token.transfer(poorGuy.address, ethers.parseEther("1")); // only 1 token
      await token.connect(poorGuy).delegate(poorGuy.address);
      await mine(1);

      await expect(
        governor.connect(poorGuy).propose(targets, values, calldatas, "bad proposal")
      ).to.be.revertedWithCustomError(governor, "GovernorInsufficientProposerVotes");
    });
  });

  describe("Treasury", () => {
    it("receives ETH correctly", async () => {
      const bal = await treasury.ethBalance();
      expect(bal).to.equal(ethers.parseEther("10"));
    });

    it("rejects direct ETH transfer from non-executor", async () => {
      await expect(
        treasury.connect(alice).transferEth(alice.address, ethers.parseEther("1"))
      ).to.be.revertedWithCustomError(treasury, "AccessControlUnauthorizedAccount");
    });

    it("rejects direct token transfer from non-executor", async () => {
      await expect(
        treasury.connect(alice).transferToken(await token.getAddress(), alice.address, 1n)
      ).to.be.revertedWithCustomError(treasury, "AccessControlUnauthorizedAccount");
    });
  });
});
