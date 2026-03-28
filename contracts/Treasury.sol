// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title Treasury
 * @notice DAO treasury — holds ETH and ERC-20 tokens
 * @dev Only the EXECUTOR_ROLE (TimelockController) can execute transfers
 *      This means all spending must go through governance → timelock
 */
contract Treasury is AccessControl {
    using SafeERC20 for IERC20;

    bytes32 public constant EXECUTOR_ROLE = keccak256("EXECUTOR_ROLE");

    event EthReceived(address indexed sender, uint256 amount);
    event EthTransferred(address indexed to, uint256 amount);
    event TokenTransferred(address indexed token, address indexed to, uint256 amount);

    constructor(address admin, address executor) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(EXECUTOR_ROLE, executor);
    }

    receive() external payable {
        emit EthReceived(msg.sender, msg.value);
    }

    /**
     * @notice Transfer ETH — only callable by governance (via timelock)
     */
    function transferEth(address payable to, uint256 amount) external onlyRole(EXECUTOR_ROLE) {
        require(address(this).balance >= amount, "Insufficient ETH");
        (bool ok, ) = to.call{value: amount}("");
        require(ok, "ETH transfer failed");
        emit EthTransferred(to, amount);
    }

    /**
     * @notice Transfer ERC-20 — only callable by governance (via timelock)
     */
    function transferToken(address token, address to, uint256 amount) external onlyRole(EXECUTOR_ROLE) {
        IERC20(token).safeTransfer(to, amount);
        emit TokenTransferred(token, to, amount);
    }

    function ethBalance() external view returns (uint256) {
        return address(this).balance;
    }

    function tokenBalance(address token) external view returns (uint256) {
        return IERC20(token).balanceOf(address(this));
    }
}
