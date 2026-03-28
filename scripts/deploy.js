const { ethers } = require("hardhat");

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying DAO with:", deployer.address);

  // 1. Governance Token
  const GovernanceToken = await ethers.getContractFactory("GovernanceToken");
  const token = await GovernanceToken.deploy("DAO Token", "DAO");
  await token.waitForDeployment();
  console.log("GovernanceToken:", await token.getAddress());

  // 2. Timelock (min delay = 2 days)
  const TimelockController = await ethers.getContractFactory("TimelockController");
  const timelock = await TimelockController.deploy(
    2 * 24 * 3600,  // minDelay: 2 days
    [],             // proposers (will be set to governor)
    [],             // executors (will be set to governor)
    deployer.address // admin
  );
  await timelock.waitForDeployment();
  console.log("TimelockController:", await timelock.getAddress());

  // 3. Governor
  const DAOGovernor = await ethers.getContractFactory("DAOGovernor");
  const governor = await DAOGovernor.deploy(
    await token.getAddress(),
    await timelock.getAddress(),
    1,                           // votingDelay: 1 block
    50400,                       // votingPeriod: ~1 week
    ethers.parseEther("1000"),   // proposalThreshold: 1000 tokens
    4                            // quorum: 4%
  );
  await governor.waitForDeployment();
  console.log("DAOGovernor:", await governor.getAddress());

  // 4. Treasury (executor = timelock)
  const Treasury = await ethers.getContractFactory("Treasury");
  const treasury = await Treasury.deploy(
    await timelock.getAddress(),
    await timelock.getAddress()
  );
  await treasury.waitForDeployment();
  console.log("Treasury:", await treasury.getAddress());

  // 5. Configure timelock: only governor can propose/execute
  const PROPOSER_ROLE = await timelock.PROPOSER_ROLE();
  const EXECUTOR_ROLE = await timelock.EXECUTOR_ROLE();
  const CANCELLER_ROLE = await timelock.CANCELLER_ROLE();
  const TIMELOCK_ADMIN_ROLE = await timelock.DEFAULT_ADMIN_ROLE();

  await timelock.grantRole(PROPOSER_ROLE, await governor.getAddress());
  await timelock.grantRole(EXECUTOR_ROLE, await governor.getAddress());
  await timelock.grantRole(CANCELLER_ROLE, await governor.getAddress());
  // Revoke deployer admin role (fully decentralized)
  await timelock.revokeRole(TIMELOCK_ADMIN_ROLE, deployer.address);

  console.log("\nDAO deployment complete!");
  console.log("Governance is now fully controlled by token holders.");
}

main().catch((e) => { console.error(e); process.exit(1); });
