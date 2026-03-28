# On-Chain DAO

Complete on-chain governance system: ERC20Votes token → Governor → Timelock → Treasury. Same architecture as Compound Finance and Uniswap governance.

## Architecture

```
Token Holders
    ↓ delegate() + propose()
DAOGovernor  ←── voting period (blocks)
    ↓ queue()
TimelockController  ←── delay period (time)
    ↓ execute()
Treasury  ←── holds ETH + tokens
```

## Proposal Lifecycle

```
Pending → Active → Succeeded/Defeated → Queued → Executed
```

| State | Description |
|---|---|
| Pending | Voting hasn't started yet (within votingDelay) |
| Active | Voting is open |
| Succeeded | Quorum reached + majority For |
| Defeated | Quorum not reached or majority Against |
| Queued | Waiting in timelock |
| Executed | Proposal carried out |

## Contracts

| Contract | Description |
|---|---|
| `GovernanceToken` | ERC20 + ERC20Votes + ERC20Permit — 100M supply |
| `DAOGovernor` | Governor with settings, counting, votes, timelock |
| `Treasury` | ETH + ERC-20 treasury, only executable via timelock |

## Quick Start

```bash
npm install
npx hardhat test
npx hardhat run scripts/deploy.js
```

## Key Security Properties

- Timelock enforces a mandatory delay between vote passing and execution
- Only token holders above threshold can create proposals
- Quorum ensures broad participation before proposals pass
- Deployer admin role revoked — governance is fully decentralized after deploy
